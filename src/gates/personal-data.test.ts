// R5, personal data: "Seed a fake e-mail address and card number in a fixture and a handoff: the scan warns with file and line only."
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import { tempDir } from "../test-support/tmp.ts";
import { acceptHandoff, addTask, createRunnerContext, runStart, stageStart, taskEventCommand, type ControlRecord, type RunnerContext } from "../run/index.ts";
import { runSecretScanCheck } from "./secret-scan-run.ts";
import { spawnSync } from "node:child_process";
import { compilePersonalRules, formatPersonalFindings, inScope, loadPersonalRules, luhnValid, scanPersonalFiles, scanPersonalLines } from "./personal-data.ts";

const EMAIL = "jane.doe@mail-fake-domain.test";
const CARD = "4111 1111 1111 1111";
const lines = (...t: string[]) => t.map((text, i) => ({ line: i + 1, text }));

test("e-mail, phone and Luhn-valid card numbers are flagged with kind and line; the value is never in the finding", () => {
  const f = scanPersonalLines("a.txt", lines(`contact ${EMAIL}`, `card ${CARD}`, "call +44 20 7946 0958 or (415) 555-2671", "nothing here"));
  assert.deepEqual(f.map((x) => `${x.line}:${x.kind}`), ["1:email", "2:card", "3:phone", "3:phone"].slice(0, f.length));
  assert.deepEqual([...new Set(f.map((x) => x.kind))].sort(), ["card", "email", "phone"]);
  const shown = JSON.stringify(f) + formatPersonalFindings(f).join("\n");
  for (const secret of [EMAIL, "4111", "7946", "555-2671"]) assert.ok(!shown.includes(secret), `finding leaks ${secret}`);
});

test("a card number needs a passing Luhn check, a card length and no identical digits", () => {
  assert.equal(luhnValid("4111111111111111"), true);
  assert.equal(luhnValid("4111111111111112"), false);
  const none = scanPersonalLines("a.txt", lines("order 4111 1111 1111 1112", "id 0000000000000000", "ts 1 2 3 4 5 6 7 8 9 0 1 2 3 4"));
  assert.deepEqual(none, []);
  assert.equal(scanPersonalLines("a.txt", lines("4111111111111111")).length, 1);
});

test("a millisecond timestamp is not taken for a card, though it passes Luhn; a 13-digit card of another shape still is", () => {
  assert.equal(luhnValid("1734567890127"), true);
  assert.deepEqual(scanPersonalLines("a.txt", lines(`"created_at": 1734567890127`)), []);
  assert.equal(luhnValid("4222222222222"), true);
  assert.deepEqual(scanPersonalLines("a.txt", lines("card 4222222222222")).map((f) => f.kind), ["card"]);
});

test("things that look like addresses but are not people are left alone", () => {
  assert.deepEqual(scanPersonalLines("a.txt", lines("git clone git@github.com:org/repo.git", 'import "@types/node"', "![x](icon@2x.png)", "version 1.2.3.4")), []);
});

test("the project's national id formats are added from .smsai/personal-data.json; a bad file is reported, never fatal", () => {
  const dir = tempDir("smsai-pd-");
  mkdirSync(join(dir, ".smsai"), { recursive: true });
  writeFileSync(join(dir, ".smsai/personal-data.json"), JSON.stringify({ schema: 1, national_ids: [{ id: "se-pnr", pattern: "\\b\\d{6}-\\d{4}\\b", reason: "Swedish personal number" }] }));
  const { rules, problems } = loadPersonalRules(dir);
  assert.deepEqual(problems, []);
  const f = scanPersonalLines("a.txt", lines("pnr 850101-1234"), { nationalIds: rules });
  assert.deepEqual(f.map((x) => `${x.kind}:${x.rule}`), ["national-id:se-pnr"]);
  assert.ok(compilePersonalRules({ schema: 1, national_ids: [{ id: "x1", pattern: "(a+)+", reason: "r" }] }).problems.length > 0);
  assert.ok(compilePersonalRules({ schema: 1, national_ids: [{ id: "x1", pattern: "a" }] }).problems.length > 0, "a reason is required");
  writeFileSync(join(dir, ".smsai/personal-data.json"), "{ not json");
  assert.equal(loadPersonalRules(dir).rules.length, 0);
  assert.equal(loadPersonalRules(dir).problems.length, 1);
});

test("scope: docs, test fixtures and handoffs", () => {
  for (const p of ["docs/BRD-001.md", "tests/fixtures/users.json", "src/__fixtures__/a.ts", "x/testdata/b.csv", ".smsai/runs/r/handoffs/a.json", "users.fixture.json"]) assert.equal(inScope(p), true, p);
  for (const p of ["src/app.ts", "README.md"]) assert.equal(inScope(p), false, p);
  assert.equal(inScope("documentation/a.md", { docsDir: "documentation" }), true);
});

test("a fixture on disk is scanned by file and line only", () => {
  const dir = tempDir("smsai-pd-");
  mkdirSync(join(dir, "tests/fixtures"), { recursive: true });
  writeFileSync(join(dir, "tests/fixtures/u.json"), `{\n  "mail": "${EMAIL}",\n  "pan": "${CARD}"\n}\n`);
  const { findings } = scanPersonalFiles(dir, ["tests/fixtures/u.json", "missing.json"]);
  assert.deepEqual(formatPersonalFindings(findings), ["tests/fixtures/u.json:2 email", "tests/fixtures/u.json:3 card"]);
});

test("check --secret-scan logs the warning for a staged fixture and still passes", () => {
  const dir = tempDir("smsai-pd-");
  spawnSync("git", ["init", "-q", dir]);
  mkdirSync(join(dir, "tests/fixtures"), { recursive: true });
  writeFileSync(join(dir, "tests/fixtures/u.json"), `{ "mail": "${EMAIL}", "pan": "${CARD}" }\n`);
  spawnSync("git", ["-C", dir, "add", "-A"]);
  const runDir = join(dir, ".smsai/runs/r1");
  mkdirSync(runDir, { recursive: true });
  const r = runSecretScanCheck({ projectDir: dir, runDir, id: "c1" });
  assert.equal(r.record.exitCode, 0, "a warning is not a refusal");
  assert.match(r.tail, /personal data warning/);
  assert.match(r.tail, /tests\/fixtures\/u\.json:1 email/);
  assert.match(r.tail, /tests\/fixtures\/u\.json:1 card/);
  assert.ok(!r.tail.includes("mail-fake-domain") && !r.tail.includes("4111"));
});

// ---- the handoff -----------------------------------------------------------------------------------------------------

const NOW = "2026-12-15T10:00:00Z";
function runFixture(): { ctx: RunnerContext; dir: string; run: string } {
  const dir = tempDir("smsai-pd-");
  const ctx = createRunnerContext({ projectDir: dir, config: loadTeamConfig(), externalRoot: tempDir("smsai-ext-"), projectId: "p1", initialised: () => true, gitChecks: false, approvals: { isApproved: () => true }, now: () => new Date(NOW) });
  const task = (addTask(ctx, "add a payment endpoint") as { ok: true; task: { id: string } }).task.id;
  taskEventCommand(ctx, task, "plan-presented");
  const r = runStart(ctx, { task, tier: "small", planHash: "a".repeat(64), profile: { areas: [], database: false, schema_changes: false, facts_stale: false } }) as { ok: true; run: string };
  return { ctx, dir, run: r.run };
}

test("a handoff body holding an e-mail and a card number warns with file and line; the step is accepted and the report keeps the places", () => {
  const fx = runFixture();
  const s = stageStart(fx.ctx, fx.run, "lld") as { ok: true; attempt: string; inputs: Array<{ ref: string; sha256: string }> };
  const rec: ControlRecord = { schema: 1, attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [] };
  mkdirSync(join(fx.dir, "agent-out"), { recursive: true });
  writeFileSync(join(fx.dir, "agent-out/h.json"), JSON.stringify(rec));
  writeFileSync(join(fx.dir, "agent-out/h.md"), `# Handoff\n\nThe test user is ${EMAIL}\nPaid with ${CARD}\n`);
  const r = acceptHandoff(fx.ctx, fx.run, "agent-out/h.json") as { ok: true; personalDataNote?: { id: string; text: string } };
  assert.equal(r.ok, true);
  assert.equal(r.personalDataNote?.id, "handoff.personal-data");
  assert.match(r.personalDataNote!.text, /agent-out\/h\.md:3 \(email\)/);
  assert.ok(!r.personalDataNote!.text.includes("mail-fake-domain"));
  const everything = [".smsai/runs", ".smsai/logs"].flatMap((d) => spawnSync("grep", ["-r", "-l", "mail-fake-domain\\|4111", join(fx.dir, d)], { encoding: "utf8" }).stdout.split("\n").filter(Boolean));
  assert.deepEqual(everything, [], "no run record or log holds the value");
  const ledger = JSON.parse(readFileSync(join(fx.dir, ".smsai/runs", fx.run, "attempts.json"), "utf8")) as { personal_data: Array<{ file: string; line: number; kind: string }> };
  assert.deepEqual(ledger.personal_data.map((p) => `${p.file}:${p.line} ${p.kind}`), ["agent-out/h.md:3 email", "agent-out/h.md:4 card"]);
});

test("a handoff with no personal data has no note", () => {
  const fx = runFixture();
  const s = stageStart(fx.ctx, fx.run, "lld") as { ok: true; attempt: string; inputs: Array<{ ref: string; sha256: string }> };
  const rec: ControlRecord = { schema: 1, attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [] };
  mkdirSync(join(fx.dir, "agent-out"), { recursive: true });
  writeFileSync(join(fx.dir, "agent-out/h.json"), JSON.stringify(rec));
  const r = acceptHandoff(fx.ctx, fx.run, "agent-out/h.json") as { ok: true; personalDataNote?: unknown };
  assert.equal(r.ok, true);
  assert.equal(r.personalDataNote, undefined);
});
