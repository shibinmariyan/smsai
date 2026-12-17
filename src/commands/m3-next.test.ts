// M3 next wave through the real CLI: the run-start baseline (R47), estimates in the plan view and the per-stage usage in the final
// report (plan section 9), and `requires_smsai` on skills, rules and policies (R10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { projectSlug, renderEstimateLines, type StageEstimate } from "../usage/index.ts";
import { tempDir } from "../test-support/tmp.ts";
import { hashSkillFiles, verifyUserSkills } from "../skills/index.ts";
import { skippedUserSkills } from "../hosts/claude-code/skills.ts";
import { excludedBy, findIncompatible, rangeProblem } from "../upgrade/compat.ts";
import { checkPolicy } from "../policy/check.ts";
import { loadLayers } from "./governance.ts";
import { listRules } from "./rule.ts";
import { fixture, git, SAMPLE_PROJECT, type Fx, approvePlan } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};

async function started(files: Record<string, string> = SAMPLE_PROJECT, before?: (fx: Fx) => Promise<void>): Promise<Fx> {
  const fx = fixture(files);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  if (before) await before(fx);
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const hash = await approvePlan(fx, "T-0001", "# Plan\n- a plan\n", "small");
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  must(await fx.cli("run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", hash));
  return fx;
}
const baselineOf = (fx: Fx): { status: string; argv: string[] } => JSON.parse(readFileSync(join(fx.dir, ".smsai/runs/run-T-0001/baseline.json"), "utf8"));
const failing = { ...SAMPLE_PROJECT, "package.json": JSON.stringify({ name: "sample-app", version: "1.0.0", scripts: { test: "node -e \"process.exit(1)\"", lint: "node --version" } }) };

// ---- R47 baseline -----------------------------------------------------------------------------------------------------

test("R47: run start runs the suite on the base commit and records it; the final report shows the baseline", async () => {
  const fx = await started();
  assert.deepEqual([baselineOf(fx).status, baselineOf(fx).argv.join(" ")], ["passed", "npm run test"]);
  must(await fx.cli("abort", "T-0001"));
  assert.match(readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8"), /## Baseline suite[^\n]*\n- `npm run test` on the base commit: passed/);
});

test("R47: a failure already in the baseline is labelled pre-existing in the check result and the final report", async () => {
  const fx = await started(failing);
  assert.equal(baselineOf(fx).status, "failed");
  const r = await fx.cli("check", "--id", "t1", "--", "npm", "run", "test");
  assert.equal(r.code, 1);
  assert.match(r.out, /failed, exit code 1 \(pre-existing: this command already failed on the base commit/);
  const other = await fx.cli("check", "--id", "l1", "--", "npm", "run", "lint");
  assert.equal(other.code, 0);
  must(await fx.cli("abort", "T-0001"));
  const report = readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8");
  assert.match(report, /`npm run test` on the base commit: failed \(exit 1\); the same failure later is pre-existing, not new/);
  assert.match(report, /t1: `npm run test` -> exit 1 \(pre-existing: also failed on the base commit\)/);
  assert.doesNotMatch(report, /l1: .*pre-existing/);
});

test("R47: a project with no test command gets 'not runnable' in the report, never passed", async () => {
  const fx = await started({ "package.json": JSON.stringify({ name: "x", version: "1.0.0" }), "src/index.js": "export {};\n" });
  assert.equal(baselineOf(fx).status, "no suite");
  must(await fx.cli("abort", "T-0001"));
  assert.match(readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8"), /not runnable: the project has no suite on record/);
});

// ---- plan view estimates ----------------------------------------------------------------------------------------------

test("plan view: --tier adds the runner's estimate per stage after the plan text, outside the plan hash", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("tasks", "add", "x"));
  const plain = must(await fx.cliIn("# Plan\n- a\n", "approval-view", "plan", "T-0001"));
  const withTier = must(await fx.cliIn("# Plan\n- a\n", "approval-view", "plan", "T-0001", "--tier", "small"));
  assert.doesNotMatch(plain, /Estimate/);
  assert.match(withTier, /Estimate \(not a bill; no prompt caching assumed\) for the stages of tier small/);
  assert.match(withTier, /\n {2}lld: no estimate \[none\]/);
  assert.equal(/sha256\): ([0-9a-f]{64})/.exec(plain)![1], /sha256\): ([0-9a-f]{64})/.exec(withTier)![1]);
  assert.equal((await fx.cliIn("# Plan\n", "approval-view", "plan", "T-0001", "--tier", "huge")).code, 2);
});

test("estimate lines: a stage with a history range is summed, one without is named and left out", () => {
  const rows: StageEstimate[] = [
    { estimate: true, stage: "lld", basis: "history", samples: 3, tokens: { low: 1000, high: 1500 }, cost: null, note: "n" },
    { estimate: true, stage: "qa", basis: "none", samples: 0, tokens: null, cost: null, note: "n" },
  ];
  const t = renderEstimateLines("small", rows).join("\n");
  assert.match(t, /lld: 1000-1500 tokens \[history\]/);
  assert.match(t, /total of the 1 stage\(s\) with an estimate: 1000-1500 tokens; 1 stage\(s\) have no estimate and are not counted/);
  assert.match(renderEstimateLines("small", [rows[1]!]).join("\n"), /no stage has an estimate yet/);
});

test("final report: usage is the per-stage report with its budget lines, from the host's records", async () => {
  const fx = await started();
  const records = tempDir("smsai-claude-");
  fx.env["CLAUDE_CONFIG_DIR"] = records;
  const dir = join(records, "projects", projectSlug(fx.dir));
  mkdirSync(dir, { recursive: true });
  const line = (id: string): string => JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), sessionId: "s1", message: { id, model: "claude-test-model", usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
  writeFileSync(join(dir, "s1.jsonl"), `${line("m1")}\n${line("m2")}\n`);
  must(await fx.cli("abort", "T-0001"));
  const report = readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8");
  assert.match(report, /## Usage\n- total: 2 request\(s\), input 200, output 40, cache read 0, cache write 0; estimated cost \(an estimate, never a bill\)/);
  assert.match(report, /2 request\(s\) fell outside every stage row/);
});

// ---- requires_smsai ---------------------------------------------------------------------------------------------------

test("requires_smsai: the range check, and a malformed range is a problem", () => {
  assert.equal(excludedBy(">=1,<2", "1.5.0"), null);
  assert.equal(excludedBy(">=2", "1.5.0"), ">=2");
  assert.equal(excludedBy(undefined, "1.5.0"), null);
  assert.equal(excludedBy("nonsense", "1.5.0"), "nonsense", "an unreadable range is not loaded");
  assert.equal(rangeProblem(">=2.3,<3"), null);
  assert.match(rangeProblem("soon")!, /not a readable range/);
  assert.match(rangeProblem(3)!, /must be a range/);
});

test("requires_smsai: a user skill outside the range is not loaded, not generated for the host, and named by doctor", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  const body = `---json\n${JSON.stringify({ schema: 1, name: "needs-new", version: "1.0.0", owner: "team", description: "Use when testing.", requires_smsai: ">=99", triggers: { keywords: [], paths: [] } })}\n---\nbody\n`;
  fx.write(".smsai/skills/project/needs-new/SKILL.md", body);
  const sha = hashSkillFiles(new Map([["SKILL.md", Buffer.from(body)]]));
  const cfgPath = join(fx.dir, ".smsai/smsai.json");
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  cfg.skills = { ...(cfg.skills ?? {}), user: { "needs-new": { roles: ["dev-1"], sha256: sha, version: "1.0.0" } } };
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  assert.deepEqual(verifyUserSkills(fx.dir, "100.0.0"), [{ name: "needs-new", status: "ok", roles: ["dev-1"] }]);
  assert.deepEqual(verifyUserSkills(fx.dir, "1.0.0"), [{ name: "needs-new", status: "incompatible", roles: ["dev-1"], requires: ">=99" }]);
  assert.match(skippedUserSkills(fx.dir)[0]!.message, /needs SMSAI >=99/);
  const d = await fx.cli("doctor");
  assert.match(d.out, /versions[^\n]*skill needs-new needs SMSAI >=99/);
  assert.match(must(await fx.cli("skill", "list")), /needs-new: incompatible \(needs SMSAI >=99; not loaded on this version\)/);
});

test("requires_smsai: a rule outside the range is listed as incompatible and does not load; run start records it and the report names it", async () => {
  const rule = `---json\n${JSON.stringify({ schema: 1, id: "NEW-ONLY-001", owner: "team", version: "1.0.0", requires_smsai: ">=99", triggers: { keywords: [], paths: [] } })}\n---\n# New\n\nA rule.\n`;
  const fx = await started(SAMPLE_PROJECT, async (f) => {
    const p = join(tempDir(), "r.md");
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, rule);
    const view = await f.cli("rule", "add", p);
    const h = /hash(?: of this rule)?: ([0-9a-f]{64})/.exec(view.out)![1]!;
    must(await f.cli("rule", "add", p, "--hash", h));
  });
  const [s] = listRules(fx.dir, "1.0.0");
  assert.deepEqual([s!.id, s!.status, s!.requires], ["NEW-ONLY-001", "incompatible", ">=99"]);
  assert.equal(listRules(fx.dir, "99.0.0")[0]!.status, "ok");
  assert.deepEqual(JSON.parse(readFileSync(join(fx.dir, ".smsai/runs/run-T-0001/attempts.json"), "utf8")).incompatible, [{ kind: "rule", name: "NEW-ONLY-001", file: ".smsai/rules/NEW-ONLY-001.md", requires: ">=99" }]);
  assert.match(must(await fx.cli("log", "--tail", "50")), /items\.incompatible/);
  must(await fx.cli("abort", "T-0001"));
  assert.match(readFileSync(join(fx.dir, ".smsai/reports/run-T-0001.md"), "utf8"), /## Rules and policies not loaded \(requires_smsai\)\n- rule NEW-ONLY-001 \(\.smsai\/rules\/NEW-ONLY-001\.md\) needs SMSAI >=99: not loaded/);
});

test("requires_smsai: a policy file outside the range loses its loosening entries (allows, check commands), keeps its tightening ones, and is named", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  const policy = { schema: 1, requires_smsai: ">=99", allow: { commands: [{ pattern: "npm run lint", reason: "lint" }] }, deny: { commands: [{ pattern: "rm -rf *", reason: "never" }] },
    check_commands: [{ name: "license-scan", command: "npm run lint", gate: "qa", reason: "licences" }], protected_paths: [{ pattern: "infra/**", reason: "owned by ops" }] };
  assert.deepEqual(checkPolicy(policy), []);
  assert.equal(checkPolicy({ schema: 1, requires_smsai: "soon" })[0]!.at, "requires_smsai");
  fx.write(".smsai/policy.json", JSON.stringify(policy));
  const io = { out: () => undefined, err: () => undefined, env: fx.env };
  const kept = loadLayers(io, fx.dir, { installed: "99.1.0" }).find((l) => l.name === "project")!;
  assert.equal(kept.policy?.allow?.commands?.length, 1);
  const cut = loadLayers(io, fx.dir, { installed: "1.0.0" }).find((l) => l.name === "project")!;
  assert.equal(cut.policy?.allow, undefined);
  assert.equal(cut.policy?.deny?.commands?.length, 1);
  assert.equal(kept.policy?.check_commands?.length, 1);
  assert.equal(cut.policy?.check_commands, undefined, "a check command runs code: it loosens, so it is dropped");
  assert.equal(cut.policy?.protected_paths?.length, 1);
  assert.equal(cut.policy?.requires_smsai, ">=99");
  assert.deepEqual(findIncompatible(fx.dir, "1.0.0").map((i) => [i.kind, i.name, i.requires]), [["policy", "project", ">=99"]]);
});

test("doctor: a project whose requires range excludes this SMSAI is reported as a version stop", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  const cfgPath = join(fx.dir, ".smsai/smsai.json");
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  cfg.requires = ">=99";
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const d = await fx.cli("doctor");
  assert.match(d.out, /stop[^\n]*versions[^\n]*version\.refused\./i);
  assert.equal(existsSync(cfgPath), true);
});
