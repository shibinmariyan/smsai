import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, cpSync } from "node:fs";
import { join } from "node:path";
import { ConfigError, checkAllTierGraphs, checkTeamConsistency, checkTierGraph, loadAgents, loadSmsaiConfig, loadStages, loadTeamConfig, loadTiers, writeSmsaiConfig, DEFAULT_CONFIG_DIR, TIER_NAMES, type StageContract } from "./index.ts";
import { tempDir } from "../test-support/tmp.ts";

const goodSmsai = { schema: 1, smsai_version: "2.0.0", requires: ">=2.0,<3", mode: "committed", hosts: ["claude-code"] };

test("R50: smsai.json loads with defaults for docs, budgets and skills", () => {
  const f = join(tempDir(), "smsai.json");
  writeFileSync(f, JSON.stringify(goodSmsai));
  const c = loadSmsaiConfig(f);
  assert.equal(c.docs, "docs/");
  assert.deepEqual(c.budgets, {});
  assert.equal(c.mode, "committed");
});

test("R50: writing smsai.json with an added host keeps its other keys, sorted", () => {
  const f = join(tempDir(), "smsai.json");
  writeFileSync(f, JSON.stringify({ ...goodSmsai, budgets: { run: { tokens: 10 } }, docs: "documentation/" }));
  const c = loadSmsaiConfig(f);
  writeSmsaiConfig(f, { ...c, hosts: [...c.hosts, "codex"] });
  const again = loadSmsaiConfig(f);
  assert.deepEqual(again.hosts, ["claude-code", "codex"]);
  assert.equal(again.docs, "documentation/");
  assert.deepEqual(again.budgets, { run: { tokens: 10 } });
  const text = readFileSync(f, "utf8");
  assert.ok(text.indexOf('"budgets"') < text.indexOf('"hosts"'));
});

test("R4: a bad smsai.json (mode, version, docs path, unknown key) names every field", () => {
  const f = join(tempDir(), "smsai.json");
  writeFileSync(f, JSON.stringify({ ...goodSmsai, mode: "shared", smsai_version: "two", docs: "../x/", extra: 1 }));
  assert.throws(() => loadSmsaiConfig(f), (e: unknown) => {
    assert.ok(e instanceof ConfigError);
    assert.deepEqual(e.issues.map((i) => i.path).sort(), ["docs", "extra", "mode", "smsai_version"]);
    return true;
  });
});

test("R49: the default stages, tiers and agents load and pass every check", () => {
  const team = loadTeamConfig(DEFAULT_CONFIG_DIR);
  assert.equal(team.stages.stages.length, 13);
  assert.equal(team.agents.agents.length, 9);
  assert.deepEqual(checkAllTierGraphs(team.tiers, team.stages), []);
  assert.deepEqual(team.tiers.tiers.trivial.stages, ["implementation"]);
  for (const t of TIER_NAMES.filter((n) => n !== "trivial")) {
    assert.ok(team.tiers.tiers[t].stages.includes("security-review") && team.tiers.tiers[t].stages.includes("qa"), t);
  }
});

const stage = (id: string, inputs: string[], produces: string[]): StageContract => ({
  id, agent: "a", runs_when: "always", overview: "o", inputs, procedure: ["p"], postconditions: ["c"], forbidden_actions: [], needed_from_user: [], produces,
});

test("R49: an unknown stage, a duplicate and a missing mandatory stage are reported", () => {
  const stages = [stage("x", [], ["d"]), stage("qa", [], ["q"])];
  const issues = checkTierGraph("small", ["x", "x", "nope", "qa"], stages);
  const msgs = issues.map((i) => `${i.path} ${i.message}`).join("\n");
  assert.match(msgs, /tiers\.small\.stages\[1\] duplicate stage "x"/);
  assert.match(msgs, /tiers\.small\.stages\[2\] unknown stage "nope"/);
  assert.match(msgs, /mandatory stage "security-review" is missing/);
  assert.deepEqual(checkTierGraph("trivial", ["x"], stages), []);
});

test("R49: an input with no source in the tier fails; a user source or an earlier stage satisfies it", () => {
  const stages = [stage("a", ["request"], ["d1"]), stage("b", ["d1"], ["d2"]), stage("c", ["d3"], ["d4"]), stage("e", ["d3|d2"], ["d5"])];
  const issues = checkTierGraph("trivial", ["a", "b", "c", "e"], stages);
  assert.equal(issues.length, 1);
  assert.match(issues[0]!.message, /stage "c" inputs\[0\] "d3" has no source/);
});

test("R49: an input made only by a later stage fails", () => {
  const stages = [stage("a", ["d2"], ["d1"]), stage("b", ["d1"], ["d2"])];
  const issues = checkTierGraph("trivial", ["a", "b"], stages);
  assert.match(issues[0]!.message, /made only by a later stage \("b"\)/);
});

test("R49: stages that need each other in a loop are reported as a cycle", () => {
  const cyc = [stage("a", ["d2"], ["d1"]), stage("b", ["d3"], ["d2"]), stage("c", ["d1"], ["d3"])];
  const issues = checkTierGraph("trivial", ["a", "b", "c"], cyc);
  assert.ok(issues.some((i) => /cycle: a -> b -> c -> a/.test(i.message)), JSON.stringify(issues));
  const ok = [stage("a", ["request"], ["d1"]), stage("b", ["d1"], ["d2"]), stage("c", ["d1", "d2"], ["d3"])];
  assert.deepEqual(checkTierGraph("trivial", ["a", "b", "c"], ok), []);
});

test("R49: loading a team whose tier breaks the graph throws a ConfigError naming tiers.json", () => {
  const dir = tempDir();
  cpSync(DEFAULT_CONFIG_DIR, dir, { recursive: true });
  const tiers = JSON.parse(readFileSync(join(dir, "tiers.json"), "utf8"));
  tiers.tiers.small.stages = ["implementation", "lld", "qa"];
  writeFileSync(join(dir, "tiers.json"), JSON.stringify(tiers));
  assert.throws(() => loadTeamConfig(dir), (e: unknown) => {
    assert.ok(e instanceof ConfigError);
    assert.match(e.file, /tiers\.json$/);
    assert.match(e.message, /mandatory stage "security-review" is missing/);
    return true;
  });
});

test("R4: a bad stage contract (empty procedure, unknown field) is refused with field paths", () => {
  const dir = tempDir();
  cpSync(DEFAULT_CONFIG_DIR, dir, { recursive: true });
  const stages = JSON.parse(readFileSync(join(dir, "stages.json"), "utf8"));
  stages.stages[3].procedure = [];
  stages.stages[3].surprise = true;
  writeFileSync(join(dir, "stages.json"), JSON.stringify(stages));
  assert.throws(() => loadStages(join(dir, "stages.json")), (e: unknown) => {
    assert.ok(e instanceof ConfigError);
    assert.deepEqual(e.issues.map((i) => i.path).sort(), ["stages[3].procedure", "stages[3].surprise"]);
    return true;
  });
});

test("R4: tiers and agents files are validated (missing tier, bad model tier)", () => {
  const dir = tempDir();
  cpSync(DEFAULT_CONFIG_DIR, dir, { recursive: true });
  const tiers = JSON.parse(readFileSync(join(dir, "tiers.json"), "utf8"));
  delete tiers.tiers.bug;
  writeFileSync(join(dir, "tiers.json"), JSON.stringify(tiers));
  assert.throws(() => loadTiers(join(dir, "tiers.json")), (e: unknown) => e instanceof ConfigError && e.issues[0]!.path === "tiers.bug");
  const agents = JSON.parse(readFileSync(join(dir, "agents.json"), "utf8"));
  agents.agents[0].model_tier = "huge";
  agents.agents[1].writable_paths = ["/etc/**", "../x"];
  writeFileSync(join(dir, "agents.json"), JSON.stringify(agents));
  assert.throws(() => loadAgents(join(dir, "agents.json")), (e: unknown) => e instanceof ConfigError && e.issues.map((i) => i.path).join() === "agents[0].model_tier,agents[1].writable_paths[0],agents[1].writable_paths[1]");
});

test("R49: stages and agents must agree (unknown agent, agent that does not list the stage)", () => {
  const team = loadTeamConfig(DEFAULT_CONFIG_DIR);
  const stages = structuredClone(team.stages);
  stages.stages[0]!.agent = "ghost";
  stages.stages[1]!.agent = "qa";
  const r = checkTeamConsistency(stages, team.agents);
  assert.deepEqual(r.stages.map((i) => i.path), ["stages[0].agent", "stages[1].agent"]);
});
