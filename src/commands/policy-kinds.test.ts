// The policy kinds through the CLI: `policy add` classifies each, removal of a tightening entry is a request, the budgets
// ceiling reaches the runner, and a branch rule stops a run before anything starts (plan section 8 items 11 and 12).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixture, git, SAMPLE_PROJECT, approvePlan, type Fx } from "./fixture.ts";
import { policy } from "./policy.ts";
import { approvalsPath, effectiveBudgets, type Io } from "./common.ts";
import { flatten, removalHash, type PolicyFile } from "../policy/layers.ts";

const run = async (fx: Fx, ...args: string[]) => {
  const lines: string[] = [];
  const io: Io = { out: (l) => lines.push(l), err: (l) => lines.push(l), env: fx.env };
  const code = await policy([...args, "--project", fx.dir], io);
  return { code, out: lines.join("\n") };
};
const write = (fx: Fx, rel: string, v: unknown): string => {
  const p = join(fx.dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v, null, 2));
  return p;
};
const hashOf = (out: string): string => /hash(?: of this policy)?: ([0-9a-f]{64})/.exec(out)![1]!;
const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};

const file: PolicyFile = {
  schema: 1,
  protected_paths: [{ pattern: "backend/legal/**", reason: "legal owns it" }],
  forbidden_paths: [{ pattern: "data/exports/**", reason: "customer data" }],
  required_stages: [{ stage: "db-review", reason: "always review the database" }],
  budgets: [{ scope: "run", pause_tokens: 100000, reason: "cost cap" }],
  branch_rules: [{ rule: "prefix", value: "feature/", reason: "naming" }],
  check_commands: [{ name: "license-scan", command: "npm run license-scan", gate: "security-review", reason: "no GPL" }],
  allow: { commands: [{ pattern: "npm run e2e", reason: "e2e" }] },
};

async function project(): Promise<Fx> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  return fx;
}

test("policy add: each kind is shown with its strength and whether it tightens or loosens; only the check command and the allow become requests", async () => {
  const fx = await project();
  const p = write(fx, "../p/kinds.json", file);
  const view = await run(fx, "add", p);
  assert.equal(view.code, 1);
  for (const [kind, text] of [["protected_paths", "backend/legal/**"], ["forbidden_paths", "data/exports/**"], ["required_stages", "db-review"], ["budgets", '"scope":"run"'], ["branch_rules", '"rule":"prefix"']] as const) {
    assert.match(view.out, new RegExp(`${kind}: .*${text.replace(/[*"]/g, "\\$&")}.* \\[enforced, tightens: applies on approval\\]`), kind);
  }
  assert.match(view.out, /check_commands: .*license-scan.* \[checked, loosens: a request/);
  assert.match(view.out, /allow\.commands: npm run e2e \[enforced, loosens/);
  const ok = await run(fx, "add", p, "--hash", hashOf(view.out));
  assert.equal(ok.code, 0, ok.out);
  assert.match(ok.out, /5 tightening entries applied, 2 requests pending approval/);
  // Item 11: the paths reach the host's settings at the next sync, and the output says so.
  assert.match(ok.out, /run `smsai sync` to add the protected and forbidden paths to the host's settings/);
  must(await fx.cli("sync"));
  const hostDeny = (JSON.parse(readFileSync(join(fx.dir, ".claude/settings.json"), "utf8")) as { permissions: { deny: string[] } }).permissions.deny;
  for (const r of ["Edit(./backend/legal/**)", "Write(./backend/legal/**)", "Read(./data/exports/**)", "Edit(./data/exports/**)"]) assert.ok(hostDeny.includes(r), r);
  const stored = JSON.parse(readFileSync(join(fx.dir, ".smsai/policy.json"), "utf8")) as PolicyFile;
  assert.deepEqual(stored.protected_paths, file.protected_paths);
  assert.deepEqual(stored.check_commands, file.check_commands);
  // the tightening entries apply now; the check command is listed as a request
  assert.match((await run(fx, "explain", "write", "backend/legal/terms.md")).out, /^deny: decided by project \(protected_paths: backend\/legal\/\*\*\): legal owns it/);
  assert.match((await run(fx, "explain", "read", "data/exports/a.csv")).out, /^deny: decided by project \(forbidden_paths/);
  const reqs = await run(fx, "requests");
  assert.match(reqs.out, /check_commands: .*license-scan.*pending/);
  assert.match(reqs.out, /allow\.commands: npm run e2e: pending/);
  assert.doesNotMatch(reqs.out, /protected_paths/);
});

test("policy check: a bad entry of a new kind is refused with its path and rule", async () => {
  const fx = await project();
  write(fx, "bad.json", { schema: 1, required_stages: [{ stage: "x y", reason: "r" }], budgets: [{ scope: "run", pause_tokens: 5 }] });
  const r = await run(fx, "check", "--file", join(fx.dir, "bad.json"));
  assert.equal(r.code, 1);
  assert.match(r.out, /required_stages\[0\]: .*stage id/);
  assert.match(r.out, /budgets\[0\]: every entry needs a "reason" \[reason-required\]/);
});

test("policy remove: taking out a protected path is a loosening request; the entry stays in force until this user approves it", async () => {
  const fx = await project();
  const p = write(fx, "../p/one.json", { schema: 1, protected_paths: [{ pattern: "backend/legal/**", reason: "legal owns it" }] });
  assert.equal((await run(fx, "add", p, "--hash", hashOf((await run(fx, "add", p)).out))).code, 0);
  const entry = flatten(JSON.parse(readFileSync(join(fx.dir, ".smsai/policy.json"), "utf8")) as PolicyFile)[0]!;
  const rm = await run(fx, "remove", entry.id);
  assert.equal(rm.code, 0, rm.out);
  assert.match(rm.out, /protected_paths\) stays in force; removal request R-[0-9a-f]{8} recorded/);
  assert.equal(JSON.parse(readFileSync(join(fx.dir, ".smsai/policy.json"), "utf8")).protected_paths.length, 1);
  assert.match((await run(fx, "explain", "write", "backend/legal/a.md")).out, /^deny/);
  const rid = /(R-[0-9a-f]{8})/.exec((await run(fx, "requests")).out)![1]!;
  const h = removalHash("protected_paths", "backend/legal/**", "protected_paths");
  assert.match((await run(fx, "requests")).out, new RegExp(`${rid} remove protected_paths: backend/legal/\\*\\*: pending`));
  // this user approves the removal request: the protection stops applying for them only
  const path = approvalsPath({ out() {}, err() {}, env: fx.env }, fx.dir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ schema: 1, approvals: [{ subject: "request", ref: rid, sha256: h, task: "", by: "sample-user", at: "2026-01-01T00:00:00Z" }], shown: [] }));
  assert.match((await run(fx, "explain", "write", "backend/legal/a.md")).out, /^deny: decided by default/);
});

test("budgets: the policy ceiling lowers the configured budgets and never raises them", async () => {
  const fx = await project();
  const cfgPath = join(fx.dir, ".smsai/smsai.json");
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  cfg.budgets = { run: { pause_tokens: 900000 }, stages: { qa: { pause_tokens: 10 } } };
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const io: Io = { out() {}, err() {}, env: fx.env };
  assert.deepEqual(effectiveBudgets(io, fx.dir), cfg.budgets);
  write(fx, ".smsai/policy.json", { schema: 1, budgets: [{ scope: "run", pause_tokens: 100000, reason: "cap" }, { scope: "stage", id: "qa", pause_tokens: 5000, reason: "higher than the config: ignored" }] });
  assert.deepEqual(effectiveBudgets(io, fx.dir), { run: { pause_tokens: 100000 }, stages: { qa: { pause_tokens: 10 } } });
});

test("branch rules: a prefix the task branch does not meet refuses run start before any branch or run is made", async () => {
  const fx = await project();
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const hash = await approvePlan(fx, "T-0001", "# Plan\n- a plan\n", "small");
  write(fx, ".smsai/policy.json", { schema: 1, branch_rules: [{ rule: "prefix", value: "feature/", reason: "naming" }] });
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  const r = await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash);
  assert.equal(r.code, 1);
  assert.match(r.out, /The task branch smsai\/T-0001-.* breaks a branch rule: the branch name must start with "feature\/" \(project policy: naming\)/);
  assert.equal(existsSync(join(fx.dir, ".smsai/runs/run-T-0001")), false);
  assert.doesNotMatch(git(fx.dir, "branch", "--list"), /smsai\//);
});
