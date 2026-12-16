// M3 wiring, second wave, through the real CLI and the library: `bug`, runner hooks for bug statuses, the rule of two in
// `policy check`, secret rules and false-positive marks, flags view, unseen approvals, doctor (bugs, secret rules, ids).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, git, SAMPLE_PROJECT, approvePlan, type Fx } from "./fixture.ts";
import { must, started, lldDone, approveDoc } from "./g2-support.ts";
import { ASK, RUNNER_ALLOW, claudeCodeSettings } from "../hosts/claude-code/settings.ts";
import { approvalsPath, type Io } from "./common.ts";
import { withLock } from "../core/lock.ts";
import { addBugTask, applyBugEvent, createBug, loadBug } from "../bugs/index.ts";
import { bugHook } from "../run/bug-hooks.ts";
import type { Runtime } from "../run/context.ts";
import { serializeDocument } from "../docs/frontmatter.ts";
import { PROTECTED_AREAS } from "../policy/core-protections.ts";

const write = (fx: Fx, rel: string, v: unknown): void => {
  const p = join(fx.dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v, null, 2));
};
async function project(files: Record<string, string> = {}): Promise<Fx> {
  const fx = fixture(files);
  assert.equal((await fx.cli("setup")).code, 0);
  return fx;
}
const NEW = ["bug", "new", "--title", "Login fails on empty password", "--severity", "high", "--step", "open login", "--expected", "a message", "--actual", "a 500 page"];

test("bug is dispatched, in the help, allowed to the runner for filing and reading, and a decision for event, set and adopt", async () => {
  const fx = await project();
  assert.match((await fx.cli("--help")).out, /bug new .*--severity/);
  const r = await fx.cli(...NEW);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /BUG-000001/);
  for (const c of ["new", "show", "check", "fix", "list"]) assert.ok(RUNNER_ALLOW.some((a) => a.startsWith(`Bash(smsai bug ${c}`)), c);
  for (const c of ["event", "set", "adopt"]) {
    assert.ok(ASK.includes(`Bash(smsai bug ${c}:*)`), c);
    assert.ok(!RUNNER_ALLOW.some((a) => a.startsWith(`Bash(smsai bug ${c}`)), c);
  }
});

test("host settings deny agent git merge, rebase and pull (R37), and .smsai files stay under the protected .smsai area", () => {
  const g = claudeCodeSettings({ writablePaths: [], mode: "committed" });
  const deny = g.entries.filter((e) => e.path.join(".") === "permissions.deny").map((e) => e.value);
  for (const c of ["git merge", "git rebase", "git pull"]) assert.ok(deny.includes(`Bash(${c}:*)`), c);
  assert.ok(PROTECTED_AREAS.some((a) => a.path === ".smsai" && a.dir), "every .smsai file (secret-rules, bugs, bug-tasks, governance, popular-packages) is under the protected area");
  assert.ok(deny.includes("Edit(./.smsai/**)") && deny.includes("Write(./.smsai/**)"));
});

test("policy check: an agent that would hold untrusted input, private data and a way to change state is refused (R56)", async () => {
  const fx = await project();
  const policy = join(fx.dir, ".smsai/policy.json");
  writeFileSync(policy, JSON.stringify({ schema: 1 }));
  assert.equal((await fx.cli("policy", "check")).code, 0);
  const f = join(fx.dir, ".smsai/agents.json");
  const agents = JSON.parse(readFileSync(f, "utf8")) as { agents: Array<{ id: string; tools: string[] }> };
  agents.agents.find((a) => a.id === "dev-1")!.tools.push("web-fetch");
  writeFileSync(f, JSON.stringify(agents));
  const bad = await fx.cli("policy", "check");
  assert.equal(bad.code, 1);
  assert.match(bad.out, /agents\.dev-1: .*\[policy\.rule-of-two\]/);
});

const ioOf = (fx: Fx): Io => ({ out: () => {}, err: () => {}, env: fx.env });
const KEY = "AKIA" + "ABCDEFGHIJKLMNOP";

test("secret scan: shows the command to mark a finding, the mark needs that view, and applies only to that line (R22)", async () => {
  const { fx } = await started("small");
  fx.write("src/k.js", `export const k = "${KEY}";\n`);
  git(fx.dir, "add", "src/k.js");
  const first = await fx.cli("check", "--secret-scan", "--id", "s1");
  assert.equal(first.code, 1, first.out + first.err);
  const line = /smsai approve secret (src\/k\.js:1) --hash ([0-9a-f]{64})/.exec(first.out);
  assert.ok(line, first.out);
  assert.doesNotMatch(first.out, new RegExp(KEY));
  // not shown at another hash
  assert.equal((await fx.cli("approve", "secret", "src/k.js:1", "--hash", "0".repeat(64))).code, 1);
  const ok = await fx.cli("approve", "secret", line![1]!, "--hash", line![2]!);
  assert.equal(ok.code, 0, ok.out + ok.err);
  assert.equal((await fx.cli("check", "--secret-scan", "--id", "s2")).code, 0);
  // the value on that line changes: scanned again
  fx.write("src/k.js", `export const k = "${KEY.slice(0, -1)}Z";\n`);
  git(fx.dir, "add", "src/k.js");
  assert.equal((await fx.cli("check", "--secret-scan", "--id", "s3")).code, 1);
});

test("secret rules: a bad file refuses run start and the scan; a good one adds a pattern", async () => {
  const { fx, plan } = await started("small", false);
  write(fx, ".smsai/secret-rules.json", { schema: 1, patterns: [{ id: "x", pattern: "(a+)+", reason: "r" }] });
  const bad = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan);
  assert.equal(bad.code, 1, bad.out);
  assert.match(bad.out, /secret rules are not valid/);
  assert.match((await fx.cli("doctor")).out, /stop: \[secret-rules\]/);
  write(fx, ".smsai/secret-rules.json", { schema: 1, patterns: [{ id: "acme-token", pattern: "acme_[0-9]{8}", reason: "internal token" }] });
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", plan));
  fx.write("src/t.js", "export const t = 'acme_12345678';\n");
  git(fx.dir, "add", "src/t.js");
  const r = await fx.cli("check", "--secret-scan", "--id", "s1");
  assert.equal(r.code, 1);
  assert.match(r.out, /acme-token|user-rule/);
});

test("an approval no view backs stops the runner (R58)", async () => {
  const fx = await project();
  const f = approvalsPath(ioOf(fx), fx.dir);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify({ schema: 1, approvals: [{ subject: "plan", ref: "T-0001", sha256: "a".repeat(64), task: "T-0001", by: "x", at: new Date().toISOString() }], shown: [] }));
  const r = await fx.cli("tasks", "add", "something");
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /no view of that hash backs/);
  assert.match((await fx.cli("doctor", "--verify-approvals")).out, /stop: \[approvals\] plan T-0001/);
});

test("bug runner events move the bug through its statuses with links, idempotently; a missing step is refused", async () => {
  const fx = await project();
  const paths = { projectDir: fx.dir, docsDir: join(fx.dir, "docs") };
  const { id } = createBug(paths, { title: "t", severity: "low", steps: ["s"], expected: "e", actual: "a", filedBy: "user" });
  const smsai = join(fx.dir, ".smsai");
  applyBugEvent(paths, id, "triage", { by: "user" });
  withLock(smsai, { command: "test" }, () => addBugTask(smsai, { bug: id, task: "T-0001", at: new Date().toISOString() }));
  const hook = (event: Parameters<typeof bugHook>[2], links?: Parameters<typeof bugHook>[3]) =>
    withLock(smsai, { command: "test" }, (lock) => bugHook({ ctx: { projectDir: fx.dir }, lock, smsaiDir: smsai, now: new Date() } as unknown as Runtime, "T-0001", event, links));
  assert.ok(hook("fix-started").refusedWith, "no fix before a reproduction");
  assert.equal(loadBug(paths, id)!.status, "triaged");
  for (const [event, status] of [["reproduced", "reproduced"], ["fix-started", "in progress"], ["fixed", "fixed"], ["verified", "verified"], ["closed", "closed"]] as const) {
    assert.deepEqual(hook(event, event === "fixed" ? { branch: "smsai/T-0001", lld: "LLD-000001" } : undefined), {});
    assert.equal(loadBug(paths, id)!.status, status);
  }
  assert.deepEqual(loadBug(paths, id)!.meta["links"], { branch: "smsai/T-0001", impl: "", lld: "LLD-000001", qa: "", test: "" });
  assert.deepEqual(hook("closed"), {}, "a repeated event is not an error");
  assert.equal(withLock(smsai, { command: "t" }, (lock) => bugHook({ ctx: { projectDir: fx.dir }, lock, smsaiDir: smsai, now: new Date() } as unknown as Runtime, "T-9999", "closed")).refusedWith, undefined);
});

test("bug-tier run: the fix does not start until the bug is reproduced; an edited bug status refuses the handoff (R36)", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  must(await fx.cli(...NEW));
  must(await fx.cli("bug", "event", "BUG-000001", "triage"));
  must(await fx.cli("bug", "fix", "BUG-000001"));
  const plan = await approvePlan(fx, "T-0001", "# Plan\n- bug tier\n", "bug");
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "bug", "--plan-hash", plan));
  must(await fx.cli("skip", "test-spec", "--reason", "test the refusal"));
  await lldDone(fx);
  await approveDoc(fx, "LLD-000001");
  const refused = await fx.cli("stage", "start", "implementation");
  assert.equal(refused.code, 1, refused.out);
  assert.match(refused.out, /bug BUG-000001 is triaged, not reproduced/);
  // an agent edits the status: the next stage end refuses
  const f = join(fx.dir, "docs/bugs/BUG-000001.md");
  writeFileSync(f, readFileSync(f, "utf8").replace('"status": "triaged"', '"status": "closed"'));
  assert.match((await fx.cli("bug", "check")).out, /1 problem/);
});

test("doctor: a bug file edited outside the runner stops; a document id that collides with the base branch is reported (R36, R39)", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  git(fx.dir, "checkout", "-q", "-b", "feature");
  fx.write("docs/brd/BRD-000001.md", serializeDocument({ id: "BRD-000001", title: "local" }, "# local\n"));
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "local brd");
  git(fx.dir, "checkout", "-q", "main");
  fx.write("docs/brd/BRD-000001.md", serializeDocument({ id: "BRD-000001", title: "base" }, "# base\n"));
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "base brd");
  git(fx.dir, "checkout", "-q", "feature");
  const d = await fx.cli("doctor");
  assert.match(d.out, /stop: \[ids\] BRD-000001 is also a different document on main \(R39\); the newer, unapproved one is renumbered after the user confirms/);
  must(await fx.cli(...NEW));
  const f = join(fx.dir, "docs/bugs/BUG-000001.md");
  writeFileSync(f, readFileSync(f, "utf8").replace('"status": "new"', '"status": "verified"'));
  assert.match((await fx.cli("doctor")).out, /stop: \[bugs\] BUG-000001: status is "verified"/);
});
