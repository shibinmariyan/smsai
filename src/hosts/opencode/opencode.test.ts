// M4 item 5: the OpenCode adapter, its settings check and its usage reader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixture, SAMPLE_PROJECT } from "../../commands/fixture.ts";
import { must } from "../../commands/g2-support.ts";
import { DECISION_COMMANDS } from "../claude-code/settings-check.ts";
import { agentBlock, bashPatterns, bashRules, globalPermission } from "./config.ts";
import { checkOpenCodeConfig, evaluate, wildcard } from "./settings-check.ts";
import { readOpenCodeUsage } from "./usage.ts";

// The doctor and run-start paths spawn `opencode debug config`; tests read the project file only, never the user's config.
process.env["SMSAI_OPENCODE_BIN"] = join(tmpdir(), "no-such-opencode-binary");

const PP = { protected: ["legal"], forbidden: ["secrets-dir/**"], readDenied: [] };

test("bash patterns: exact and with arguments; the later rule wins, so asks and denies hold over the runner's allows", () => {
  assert.deepEqual(bashPatterns("Bash(smsai status)"), ["smsai status"]);
  assert.deepEqual(bashPatterns("Bash(smsai check:*)"), ["smsai check", "smsai check *"]);
  const r = bashRules();
  assert.equal(Object.keys(r)[0], "*");
  for (const c of DECISION_COMMANDS) assert.equal(evaluate([r], c), "ask", c);
  assert.equal(evaluate([r], "smsai status"), "allow");
  assert.equal(evaluate([r], "smsai stage start lld"), "allow");
  assert.equal(evaluate([r], "git diff --cached"), "allow");
  for (const c of ["env", "printenv HOME", "git merge x", "git push", "rm -rf /", "npm install x"]) assert.equal(evaluate([r], c), "deny", c);
  assert.ok(wildcard("smsai check *", "smsai check -- npm test"));
  assert.ok(!wildcard("smsai check *", "smsai checkx"));
});

test("an agent's block: its own write paths, protected areas denied after them, tools it lacks denied, only the Lead delegates", () => {
  const g = globalPermission(PP);
  const skipped: Array<{ path: string; reason: string }> = [];
  const dev = agentBlock({ id: "d", name: "Dev", stages: ["impl"], tools: ["read", "search", "edit", "write", "shell"], writable: ["src/**", ".smsai/**"], lead: false }, ["opencode.json", ".smsai", ".smsai/**"], skipped);
  const layers = (a: Record<string, unknown>, tool: string) => [g["*"], g[tool], (a["permission"] as Record<string, unknown>)[tool]].filter((x) => x !== undefined);
  assert.equal(evaluate(layers(dev, "edit"), "src/a.ts"), "allow");
  assert.equal(evaluate(layers(dev, "edit"), ".smsai/state.json"), "deny");
  assert.equal(evaluate(layers(dev, "edit"), "opencode.json"), "deny");
  assert.equal(evaluate(layers(dev, "edit"), "README.md"), "deny");
  assert.equal(evaluate(layers(dev, "task"), "general"), "deny");
  assert.ok(skipped.some((s) => s.path === ".smsai/**"), "a protected writable path is skipped and reported");
  const reader = agentBlock({ id: "r", name: "Reader", stages: ["review"], tools: ["read", "search"], writable: [], lead: false }, [], []);
  assert.equal((reader["permission"] as Record<string, unknown>)["edit"], "deny");
  assert.equal((reader["permission"] as Record<string, unknown>)["bash"], "deny");
  const lead = agentBlock({ id: "lead", name: "Lead", stages: ["*"], tools: ["read", "search", "shell"], writable: [], lead: true }, [], []);
  assert.equal(lead["mode"], "primary");
  assert.equal(evaluate(layers(lead, "task"), "general"), "deny");
  assert.equal(evaluate(layers(lead, "task"), "smsai-analyst"), "allow");
  assert.equal(evaluate([g["read"]], "/p/.env"), "deny");
  assert.equal(evaluate([g["read"]], "/p/.env.example"), "allow");
  assert.equal(evaluate([g["read"]], "secrets-dir/a"), "deny");
  assert.equal(evaluate([g["edit"]], "legal/x"), "deny");
});

test("setup for OpenCode: opencode.json, body-only prompts, skills; default_agent only with consent; the check passes as partly enforced", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup", "--hosts", "opencode"));
  const cfg = JSON.parse(readFileSync(join(fx.dir, "opencode.json"), "utf8")) as Record<string, any>;
  assert.equal(cfg.permission["*"], "deny");
  assert.equal(cfg.default_agent, undefined);
  assert.equal(cfg.agent["smsai-lead"].mode, "primary");
  assert.equal(cfg.agent["smsai-lead"].prompt, "{file:./.opencode/smsai/agents/lead.md}");
  const prompt = readFileSync(join(fx.dir, ".opencode/smsai/agents/lead.md"), "utf8");
  assert.ok(!prompt.startsWith("---"), "the prompt file has no front matter (H-23)");
  assert.ok(existsSync(join(fx.dir, ".opencode/skills/smsai-handoff/SKILL.md")));
  assert.ok(!existsSync(join(fx.dir, ".claude")), "no Claude Code files for an OpenCode-only setup");
  const r = checkOpenCodeConfig({ config: cfg, source: "resolved" });
  assert.deepEqual(r.findings.filter((f) => f.severity === "stop"), []);
  assert.equal(r.level, "partly enforced");
  assert.ok(r.findings.some((f) => f.rule === "lead-not-default"));
  must(await fx.cli("setup", "--consent-instructions"));
  const cfg2 = JSON.parse(readFileSync(join(fx.dir, "opencode.json"), "utf8")) as Record<string, any>;
  assert.equal(cfg2.default_agent, "smsai-lead");
  // The consent is kept by sync although OpenCode has no instruction block (smoke 2026-12-22: sync dropped default_agent).
  must(await fx.cli("sync"));
  assert.equal((JSON.parse(readFileSync(join(fx.dir, "opencode.json"), "utf8")) as Record<string, any>).default_agent, "smsai-lead");
  const d = await fx.cli("doctor");
  assert.match(d.out, /doctor \(opencode: partly enforced\)/);
  assert.match(d.out, /checked opencode\.json only/);
});

test("a project with its own permission block: never merged; setup says so, doctor and run start stop", async () => {
  const fx = fixture({ ...SAMPLE_PROJECT, "opencode.json": JSON.stringify({ permission: { edit: "allow" } }) });
  const r = await fx.cli("setup", "--hosts", "opencode");
  assert.match(r.out, /note: opencode\.json permission: .*SMSAI does not change it/);
  assert.deepEqual(JSON.parse(readFileSync(join(fx.dir, "opencode.json"), "utf8")).permission, { edit: "allow" });
  const d = await fx.cli("doctor");
  assert.equal(d.code, 1);
  assert.match(d.out, /\[default-allow\]/);
  const { runStartRefusal } = await import("../../commands/prerun.ts");
  const refusal = runStartRefusal({ out: () => {}, err: () => {}, env: fx.env, stdin: () => "" }, fx.dir);
  assert.ok(refusal && JSON.stringify(refusal).includes("default-allow"));
});

test("the check stops a loosened config: default allow, a decision allowed, an unlimited Lead, a writable .smsai", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup", "--hosts", "opencode", "--consent-instructions"));
  const base = (): Record<string, any> => JSON.parse(readFileSync(join(fx.dir, "opencode.json"), "utf8"));
  const rules = (c: Record<string, any>) => checkOpenCodeConfig({ config: c, source: "resolved" }).findings.filter((f) => f.severity === "stop").map((f) => f.rule);
  const a = base(); a.permission["*"] = "allow";
  assert.ok(rules(a).includes("default-allow"));
  const b = base(); b.agent["smsai-analyst"].permission.bash = { "smsai *": "allow" };
  assert.ok(rules(b).includes("decision-allowed"));
  const c = base(); c.agent["smsai-lead"].permission.task = { "*": "allow" };
  assert.ok(rules(c).includes("task-unlimited"));
  const d = base(); d.agent["smsai-qa"].permission.edit = { "*": "allow" };
  assert.ok(rules(d).includes("protected-writable"));
  const e = base(); delete e.agent["smsai-lead"];
  assert.ok(rules(e).includes("settings-missing"));
  assert.ok(rules({ permission: {} }).includes("default-allow"));
  assert.deepEqual(checkOpenCodeConfig({ config: null, source: "none", note: "x" }).findings.map((f) => f.rule), ["settings-missing"]);
  // Masked values from `opencode debug config` never count as allow.
  const m = base(); m.permission.read["*credentials*.json"] = "***";
  assert.deepEqual(rules(m), []);
});

test("usage: sessions of this project from opencode.db, sub-agents by parent, reasoning counted as output", () => {
  const dir = mkdtempSync(join(tmpdir(), "smsai-ocdb-"));
  try {
    const dbPath = join(dir, "opencode.db");
    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec("create table session (id text primary key, project_id text, parent_id text, directory text not null, agent text, time_created integer)");
    db.exec("create table message (id text primary key, session_id text not null, time_created integer not null, time_updated integer, data text not null)");
    const proj = join(dir, "proj");
    const ins = db.prepare("insert into session (id, project_id, parent_id, directory, agent, time_created) values (?, 'p', ?, ?, ?, 0)");
    ins.run("ses_a", null, proj, "smsai-lead");
    ins.run("ses_b", "ses_a", "/elsewhere", "smsai-analyst");
    ins.run("ses_x", null, "/other/project", "build");
    const msg = db.prepare("insert into message (id, session_id, time_created, time_updated, data) values (?, ?, ?, 0, ?)");
    const t = (i: number, o: number, r: number, cr: number, cw: number) => ({ input: i, output: o, reasoning: r, cache: { read: cr, write: cw } });
    msg.run("m1", "ses_a", 1_000, JSON.stringify({ role: "user" }));
    msg.run("m2", "ses_a", 2_000, JSON.stringify({ role: "assistant", modelID: "big-pickle", time: { created: 2_000 }, tokens: t(10, 5, 2, 100, 7) }));
    msg.run("m3", "ses_b", 3_000, JSON.stringify({ role: "assistant", modelID: "big-pickle", time: { created: 3_000 }, tokens: t(1, 1, 0, 0, 0) }));
    msg.run("m4", "ses_b", 4_000, JSON.stringify({ role: "assistant" }));
    msg.run("m5", "ses_x", 5_000, JSON.stringify({ role: "assistant", tokens: t(999, 999, 0, 0, 0) }));
    db.close();
    const r = readOpenCodeUsage(proj, { dbPath });
    assert.ok(r.available);
    if (!r.available) return;
    assert.equal(r.sessions.length, 1);
    const s = r.sessions[0]!;
    assert.equal(s.sessionId, "ses_a");
    assert.deepEqual(s.main!.tokens, { input: 10, output: 7, cacheRead: 100, cacheWrite: 7 });
    assert.equal(s.subAgents.length, 1);
    assert.equal(s.subAgents[0]!.agentId, "smsai-analyst");
    assert.equal(s.subAgents[0]!.requests[0]!.timestamp, new Date(3_000).toISOString());
    assert.deepEqual(s.tokens, { input: 11, output: 8, cacheRead: 100, cacheWrite: 7 });
    assert.equal(r.problems.filter((p) => p.kind === "missing-usage").length, 1);
    assert.equal(readOpenCodeUsage(join(dir, "none"), { dbPath }).available, false);
    assert.equal(readOpenCodeUsage(proj, { dbPath: join(dir, "missing.db") }).available, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a developer writes its confirmed folders, its IMPL folder and its handoff record (smoke 2026-12-22)", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup", "--hosts", "opencode"));
  must(await fx.cli("init", "--scan"));
  const hash = (await fx.json<{ sha256: string }>("init", "--scan")).sha256;
  must(await fx.cli("init", "--confirm", "--hash", hash));
  must(await fx.cli("sync"));
  const cfg = JSON.parse(readFileSync(join(fx.dir, "opencode.json"), "utf8")) as Record<string, any>;
  const devs = Object.entries(cfg.agent as Record<string, any>).filter(([n]) => /^smsai-dev/.test(n));
  assert.ok(devs.length > 0);
  for (const [n, a] of devs) {
    const edit = a.permission.edit as Record<string, string>;
    assert.equal(edit["docs/handoffs/**"], "allow", n);
    assert.equal(edit["docs/impl/**"], "allow", n);
    assert.equal(evaluate([cfg.permission.edit, edit], ".smsai/state.json"), "deny", n);
  }
});
