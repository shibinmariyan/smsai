// Policy kinds wired into the runner (plan section 8 items 11 and 12): protected paths at handoff, required stages at run
// start and skip, check commands at the stage gate, and the commit gate's protected paths.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import { commitGate } from "../gates/commit-gate.ts";
import { stagedTreeHash } from "../gates/tree-hash.ts";
import { git as gitRun } from "../git/git.ts";
import { type Layer, type PolicyFile } from "../policy/layers.ts";
import { protectedPathProblems } from "../policy/kinds.ts";
import { tempDir } from "../test-support/tmp.ts";
import { runDirOf } from "./context.ts";
import { addTask, runStart, skipStage, taskEventCommand } from "./index.ts";
import { doc, fixture, must, NONE, PLAN, record, refused, startRun, submit } from "./r-gaps-support.ts";
import { stageStart } from "./index.ts";

const layerOf = (policy: PolicyFile, extra: Partial<Layer> = {}): (() => Layer[]) => () => [{ name: "project", policy, ...extra }];

function lldHandoff(fx: ReturnType<typeof fixture>, run: string, over: object = {}): ReturnType<typeof submit> {
  fx.write("docs/lld/LLD-1.md", doc("LLD-1"));
  const s = must(stageStart(fx.ctx, run, "lld"));
  return submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { changed_paths: ["docs/lld/LLD-1.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-1.md" }], ...over }));
}

test("protected paths: a handoff that changes one is rejected with the entry's reason; a policy that does not cover the path accepts it", () => {
  const fx = fixture(loadTeamConfig(), { policyLayers: layerOf({ schema: 1, protected_paths: [{ pattern: "docs/lld/**", reason: "design is frozen" }] }) });
  const { run } = startRun(fx);
  const r = lldHandoff(fx, run);
  refused(r, "handoff.rejected.path-protected");
  assert.match(r.message.text, /docs\/lld\/LLD-1\.md.*project policy.*protected path: design is frozen/);
  const ok = fixture(loadTeamConfig(), { policyLayers: layerOf({ schema: 1, protected_paths: [{ pattern: "docs/other/**", reason: "x" }] }) });
  must(lldHandoff(ok, startRun(ok).run));
});

test("forbidden paths: a handoff that changes one is rejected too", () => {
  const fx = fixture(loadTeamConfig(), { policyLayers: layerOf({ schema: 1, forbidden_paths: [{ pattern: "docs/lld", reason: "customer data lives here" }] }) });
  const { run } = startRun(fx);
  refused(lldHandoff(fx, run), "handoff.rejected.path-protected");
});

test("required stages: run start keeps a stage the profile would leave out; a tier without it cannot start; skip is refused", () => {
  const required = layerOf({ schema: 1, required_stages: [{ stage: "infrastructure", reason: "always review infra" }] });
  const plain = fixture();
  const task = must(addTask(plain.ctx, "x")).task.id;
  must(taskEventCommand(plain.ctx, task, "plan-presented"));
  plain.approve({ subject: "plan", ref: task, sha256: PLAN });
  assert.equal(must(runStart(plain.ctx, { task, tier: "standard", planHash: PLAN, profile: NONE })).items.some((i) => i.name === "infrastructure"), false);

  const fx = fixture(loadTeamConfig(), { policyLayers: required });
  const t = must(addTask(fx.ctx, "x")).task.id;
  must(taskEventCommand(fx.ctx, t, "plan-presented"));
  fx.approve({ subject: "plan", ref: t, sha256: PLAN });
  const started = must(runStart(fx.ctx, { task: t, tier: "standard", planHash: PLAN, profile: NONE }));
  assert.equal(started.items.some((i) => i.name === "infrastructure"), true);
  const skip = skipStage(fx.ctx, started.run, "infrastructure", "not needed");
  refused(skip, "stage.skip-refused.required");
  assert.match(skip.message.text, /required by the project policy \(always review infra\)/);
  // a stage the policy does not require can still be skipped by the user
  assert.equal(skipStage(fx.ctx, started.run, "db-assessment", "no database").ok, false); // omitted from this plan: unknown stage, not a policy refusal

  const small = fixture(loadTeamConfig(), { policyLayers: required });
  const s = must(addTask(small.ctx, "x")).task.id;
  must(taskEventCommand(small.ctx, s, "plan-presented"));
  small.approve({ subject: "plan", ref: s, sha256: PLAN });
  const no = runStart(small.ctx, { task: s, tier: "small", planHash: PLAN, profile: NONE });
  refused(no, "run.refused.required-stage");
  assert.equal(existsSync(runDirOf(small.ctx, `run-${s}`)), false);
});

test("check commands: an approved one runs at its gate and a failure rejects the handoff; an unapproved one and one with other paths do not run", () => {
  const policy = (command: string, extra: object = {}): PolicyFile => ({ schema: 1, check_commands: [{ name: "gate-one", command, gate: "lld", reason: "design rule", ...extra }] });
  const exec = process.execPath;
  const pass = fixture(loadTeamConfig(), { policyLayers: layerOf(policy(`${exec} --version`), { approved: () => true }) });
  const p = startRun(pass);
  must(lldHandoff(pass, p.run));
  assert.ok(readdirSync(join(runDirOf(pass.ctx, p.run), "checks")).some((f) => /^gate-gate-one-1\.json$/.test(f)));

  const fail = fixture(loadTeamConfig(), { policyLayers: layerOf(policy(`${exec} --no-such-flag-x`), { approved: () => true }) });
  const f = startRun(fail);
  const r = lldHandoff(fail, f.run);
  refused(r, "handoff.rejected.check-command");
  assert.match(r.message.text, /project policy's check gate-one failed \(exit/);

  const unapproved = fixture(loadTeamConfig(), { policyLayers: layerOf(policy(`${exec} --no-such-flag-x`), { approved: () => false }) });
  const u = startRun(unapproved);
  must(lldHandoff(unapproved, u.run));
  assert.equal(existsSync(join(runDirOf(unapproved.ctx, u.run), "checks")), false);

  const other = fixture(loadTeamConfig(), { policyLayers: layerOf(policy(`${exec} --no-such-flag-x`, { paths: ["src/**"] }), { approved: () => true }) });
  const o = startRun(other);
  must(lldHandoff(other, o.run));
  assert.equal(existsSync(join(runDirOf(other.ctx, o.run), "checks")), false);
});

test("check commands: the core protections are checked again before each run", () => {
  // approved while allowed, but the stored command now names a protected program: refused at run time, nothing spawned
  const fx = fixture(loadTeamConfig(), { policyLayers: layerOf({ schema: 1, check_commands: [{ name: "bad", command: "printenv", gate: "lld", reason: "r" }] }, { approved: () => true }) });
  const { run } = startRun(fx);
  const r = lldHandoff(fx, run);
  refused(r, "handoff.rejected.check-command");
  assert.match(r.message.text, /was refused/);
});

test("commit gate: a staged path under a protected or forbidden policy path is refused; others commit", () => {
  const root = tempDir("smsai-kinds-");
  const repo = join(root, "repo"), hooks = join(root, "hooks");
  mkdirSync(repo); mkdirSync(hooks);
  const g = (...a: string[]): string => gitRun(repo, a);
  g("init", "-q", "-b", "main"); g("config", "user.name", "T"); g("config", "user.email", "t@example.com"); g("config", "commit.gpgsign", "false");
  writeFileSync(join(repo, "a.txt"), "one\n"); g("add", "-A"); g("-c", `core.hooksPath=${hooks}`, "commit", "-q", "--no-verify", "-m", "base");
  mkdirSync(join(repo, "backend/legal"), { recursive: true });
  writeFileSync(join(repo, "backend/legal/terms.md"), "t\n");
  writeFileSync(join(repo, "app.ts"), "export {};\n");
  g("add", "-A");
  const msgFile = join(root, "m.txt");
  writeFileSync(msgFile, "m\n");
  const layers: Layer[] = [{ name: "project", policy: { schema: 1, protected_paths: [{ pattern: "backend/legal/**", reason: "legal owns it" }] } }];
  const input = { repo, clearedTreeHash: stagedTreeHash(repo, []).hash, exclusions: [] as string[], mode: "committed" as const, generatedLockPaths: [] as string[], messageFile: msgFile, emptyHooksDir: hooks, policyPathHit: (p: string) => protectedPathProblems(layers, [p])[0]?.reason ?? null };
  const no = commitGate(input);
  assert.ok(!no.ok && no.refusals.some((x) => x.code === "policy-path" && x.paths?.join() === "backend/legal/terms.md" && /legal owns it/.test(x.detail)));
  g("reset", "-q", "backend/legal/terms.md");
  const yes = commitGate({ ...input, clearedTreeHash: stagedTreeHash(repo, []).hash });
  assert.ok(yes.ok);
});
