// R10: upgrading SMSAI does not break a run in progress, or says clearly why; teammates on other versions are told.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import { fixture, SAMPLE_PROJECT } from "../commands/fixture.ts";
import { runUpgrade } from "../commands/upgrade.ts";
import type { Io } from "../commands/common.ts";
import { tempDir } from "../test-support/tmp.ts";
import { abortTask, addTask, createRunnerContext, runStart, stageStart, taskEventCommand, type RunnerContext } from "../run/index.ts";
import { classifyEntry } from "./plan.ts";
import { changeKind, rangeFor, satisfies } from "./semver.ts";
import { REGISTRY, type Registry } from "./schemas.ts";

test("versions: ranges, and what kind of step a change is", () => {
  assert.equal(satisfies("2.3.1", ">=2.3,<3"), true);
  assert.equal(satisfies("2.2.4", ">=2.3,<3"), false);
  assert.equal(satisfies("3.0.0", ">=2.3,<3"), false);
  assert.equal(satisfies("0.0.0", "garbage"), false, "an unreadable range refuses, never guesses");
  assert.equal(satisfies("1.0.0-pre.1", ">=1.0.0"), false, "a pre-release is before its release");
  assert.deepEqual(["1.0.0>1.0.1", "1.0.0>1.1.0", "1.4.0>2.0.0", "1.1.0>1.0.0", "1.0.0>1.0.0"].map((p) => changeKind(...(p.split(">") as [string, string]))), ["patch", "minor", "major", "downgrade", "same"]);
  assert.equal(rangeFor("2.3.1"), ">=2.3.1,<3");
});

// ---- the runner: refusals and the run in progress -------------------------------------------------------------------

const NOW = "2026-12-15T10:00:00Z";
const EXTRA: Registry = {
  types: [...REGISTRY.types, { id: "extra", scope: "run", file: "extra.json", current: 2, oldest: 1 }],
  migrations: [{ type: "extra", from: 1, migrate: (d) => ({ ...d, added: true }) }],
};
function config(dir: string, recorded: string, requires: string): void {
  mkdirSync(join(dir, ".smsai"), { recursive: true });
  writeFileSync(join(dir, ".smsai/smsai.json"), JSON.stringify({ schema: 1, smsai_version: recorded, requires, mode: "committed", hosts: [], docs: "docs/", budgets: {}, skills: {} }));
}
function ctxFor(dir: string, installed: string, registry?: Registry): RunnerContext {
  return createRunnerContext({ projectDir: dir, config: loadTeamConfig(), externalRoot: join(dir, "..", "ext-" + dir.split("/").pop()), projectId: "p1", initialised: () => true, gitChecks: false, approvals: { isApproved: () => true }, now: () => new Date(NOW), versions: { installed, ...(registry ? { registry } : {}) } });
}
function startRun(ctx: RunnerContext): string {
  const task = (addTask(ctx, "add a payment endpoint") as { ok: true; task: { id: string } }).task.id;
  taskEventCommand(ctx, task, "plan-presented");
  return (runStart(ctx, { task, tier: "small", planHash: "a".repeat(64), profile: { areas: [], database: false, schema_changes: false, facts_stale: false } }) as { ok: true; run: string }).run;
}
const ledgerOf = (dir: string, run: string): Record<string, unknown> => JSON.parse(readFileSync(join(dir, ".smsai/runs", run, "attempts.json"), "utf8")) as Record<string, unknown>;

test("a run records the SMSAI version and schemas it started with", () => {
  const dir = tempDir("smsai-up-");
  config(dir, "1.2.0", ">=1.2.0,<2");
  const run = startRun(ctxFor(dir, "1.2.0"));
  assert.deepEqual(ledgerOf(dir, run)["started_with"], { smsai_version: "1.2.0", schemas: { "smsai.json": 1, "generated.lock": 1, "tasks.json": 1, "governance.json": 1, "bugs.json": 1, "facts-confirmed.json": 1, "views.json": 1, "run state": 1, "run ledger": 1, "run baseline": 1, "run check scripts": 1 } });
});

test("after a minor upgrade the run continues and its state is migrated at the next runner call", () => {
  const dir = tempDir("smsai-up-");
  config(dir, "1.2.0", ">=1.2.0,<2");
  const run = startRun(ctxFor(dir, "1.2.0"));
  writeFileSync(join(dir, ".smsai/runs", run, "extra.json"), JSON.stringify({ schema: 1, n: 1 }));
  // `smsai upgrade` to 1.3.0 has run: the project records it.
  config(dir, "1.3.0", ">=1.3.0,<2");
  const ctx = ctxFor(dir, "1.3.0", EXTRA);
  const s = stageStart(ctx, run, "lld");
  assert.equal(s.ok, true, s.message.text);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, ".smsai/runs", run, "extra.json"), "utf8")), { schema: 2, n: 1, added: true });
  const l = ledgerOf(dir, run) as { started_with: { smsai_version: string }; migrated_to: { smsai_version: string; schemas: Record<string, number> } };
  assert.equal(l.started_with.smsai_version, "1.2.0");
  assert.equal(l.migrated_to.smsai_version, "1.3.0");
  assert.equal(l.migrated_to.schemas["extra"], 2);
  // The next call finds the sealed copy matching, so the migration is not reported as tampering.
  assert.equal(stageStart(ctx, run, "lld").ok, true);
});

test("after a major upgrade the run stops with a message to finish it on the old version or abort it", () => {
  const dir = tempDir("smsai-up-");
  config(dir, "1.2.0", ">=1.2.0,<2");
  const run = startRun(ctxFor(dir, "1.2.0"));
  config(dir, "2.0.0", ">=2.0.0,<3");
  const r = stageStart(ctxFor(dir, "2.0.0"), run, "lld");
  assert.equal(r.ok, false);
  assert.equal(r.message.id, "version.stopped.major-run");
  assert.match(r.message.text, /started on SMSAI 1\.2\.0/);
  assert.match(r.message.text, /finish the run on 1\.2\.0, or abort it/);
  const task = (JSON.parse(readFileSync(join(dir, ".smsai/tasks.json"), "utf8")) as { tasks: Array<{ id: string }> }).tasks[0]!.id;
  assert.equal(abortTask(ctxFor(dir, "2.0.0"), task).ok, true, "abort is the way out the message names");
});

test("an older SMSAI against a project whose requires excludes it refuses and names the range", () => {
  const dir = tempDir("smsai-up-");
  config(dir, "2.3.1", ">=2.3,<3");
  const r = addTask(ctxFor(dir, "2.2.4"), "anything");
  assert.equal(r.ok, false);
  assert.equal(r.message.id, "version.refused.requires");
  assert.match(r.message.text, /needs SMSAI >=2\.3,<3 .*you have 2\.2\.4/);
});

test("a file with a newer schema is refused with the version to install", () => {
  const dir = tempDir("smsai-up-");
  config(dir, "2.3.1", ">=2.3,<3");
  writeFileSync(join(dir, ".smsai/tasks.json"), JSON.stringify({ schema: 2, next: 1, tasks: [] }));
  const r = addTask(ctxFor(dir, "2.3.1"), "anything");
  assert.equal(r.ok, false);
  assert.equal(r.message.id, "version.refused.schema-newer");
  assert.match(r.message.text, /\.smsai\/tasks\.json has schema 2.*install SMSAI 2\.3\.1 or later/);
});

test("facts-confirmed.json and views.json are registered: a newer schema in either is refused", () => {
  for (const file of ["facts-confirmed.json", "views.json"]) {
    const dir = tempDir("smsai-up-");
    config(dir, "2.3.1", ">=2.3,<3");
    writeFileSync(join(dir, ".smsai", file), JSON.stringify({ schema: 2 }));
    const r = addTask(ctxFor(dir, "2.3.1"), "anything");
    assert.equal(r.ok, false, file);
    assert.equal(r.message.id, "version.refused.schema-newer", file);
    assert.match(r.message.text, new RegExp(`\\.smsai/${file.replace(".", "\\.")} has schema 2`));
  }
});

test("a newer package without `smsai upgrade` makes the runner refuse and say why; a patch step does not", () => {
  const dir = tempDir("smsai-up-");
  config(dir, "2.3.1", ">=2.3,<3");
  const r = addTask(ctxFor(dir, "2.4.0"), "anything");
  assert.equal(r.ok, false);
  assert.equal(r.message.id, "version.refused.upgrade-needed");
  assert.match(r.message.text, /run smsai upgrade/);
  assert.equal(addTask(ctxFor(dir, "2.3.2"), "anything").ok, true);
});

test("a run started before versions were recorded, or no version support at all, is left alone", () => {
  const dir = tempDir("smsai-up-");
  config(dir, "2.3.1", ">=2.3,<3");
  const bare = createRunnerContext({ projectDir: dir, config: loadTeamConfig(), externalRoot: tempDir("smsai-ext-"), projectId: "p1", initialised: () => true, gitChecks: false, approvals: { isApproved: () => true }, now: () => new Date(NOW) });
  assert.equal(addTask(bare, "x").ok, true);
});

// ---- smsai upgrade ----------------------------------------------------------------------------------------------------

function io(): { io: Io; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return { io: { out: (l) => void out.push(l), err: (l) => void err.push(l), env: {} }, out, err };
}
const BUGS: Registry = {
  types: REGISTRY.types.map((t) => (t.id === "bugs.json" ? { ...t, current: 2 } : t)),
  migrations: [{ type: "bugs.json", from: 1, migrate: (d) => ({ ...d, migrated: true }) }],
};


/** Setup writes the installed package's version (0.0.0 on dev, the release version in a release snapshot); these
 * tests start from a project last written by 0.0.0, whatever the package's own version is. */
function pinProjectVersion(dir: string, version: string): void {
  const f = join(dir, ".smsai/smsai.json");
  const cfg = JSON.parse(readFileSync(f, "utf8")) as Record<string, unknown>;
  cfg["smsai_version"] = version;
  cfg["requires"] = `>=${version},<${Number(version.split(".")[0]) + 1}`;
  writeFileSync(f, JSON.stringify(cfg, null, 2) + "\n");
}

test("smsai upgrade shows the view first and writes nothing; the hash applies exactly that view, with backups", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  pinProjectVersion(fx.dir, "0.0.0");
  fx.write(".smsai/bugs.json", JSON.stringify({ schema: 1, bugs: {} }));
  fx.write(".smsai/skills/project/old-skill/SKILL.md", '---json\n{"name":"old-skill","requires_smsai":">=9"}\n---\nbody\n');
  const before = readFileSync(join(fx.dir, ".smsai/smsai.json"), "utf8");
  const v = io();
  assert.equal(runUpgrade(["--project", fx.dir], v.io, "0.1.0", BUGS), 0, v.err.join("\n"));
  const text = v.out.join("\n");
  assert.match(text, /SMSAI 0\.0\.0 to 0\.1\.0 \(minor\)/);
  assert.match(text, /\.smsai\/bugs\.json: schema 1 -> 2/);
  assert.match(text, /NOT LOADED after the upgrade: skill old-skill .*requires SMSAI >=9/);
  assert.match(text, /pack policy changes: none|pack policy changes on the host/);
  assert.equal(readFileSync(join(fx.dir, ".smsai/smsai.json"), "utf8"), before, "the view writes nothing");
  const hash = /view hash: ([0-9a-f]{64})/.exec(text)![1]!;

  const bad = io();
  assert.equal(runUpgrade(["--project", fx.dir, "--hash", "0".repeat(64)], bad.io, "0.1.0", BUGS), 1);
  assert.match(bad.err.join("\n"), /not this view's/);
  assert.equal(readFileSync(join(fx.dir, ".smsai/smsai.json"), "utf8"), before);

  const a = io();
  assert.equal(runUpgrade(["--project", fx.dir, "--hash", hash], a.io, "0.1.0", BUGS), 0, a.err.join("\n"));
  const cfg = JSON.parse(readFileSync(join(fx.dir, ".smsai/smsai.json"), "utf8")) as { smsai_version: string; requires: string };
  assert.deepEqual([cfg.smsai_version, cfg.requires], ["0.1.0", ">=0.1.0,<1"]);
  assert.deepEqual(JSON.parse(readFileSync(join(fx.dir, ".smsai/bugs.json"), "utf8")), { schema: 2, bugs: {}, migrated: true });
  assert.equal(readFileSync(join(fx.dir, ".smsai/backup/0.0.0/smsai.json"), "utf8"), before, "the old smsai.json is kept");
  assert.deepEqual(JSON.parse(readFileSync(join(fx.dir, ".smsai/backup/0.0.0/bugs.json"), "utf8")), { schema: 1, bugs: {} });
  assert.ok(existsSync(join(fx.dir, ".smsai/backup/0.0.0/generated.lock")));
  const again = io();
  assert.equal(runUpgrade(["--project", fx.dir], again.io, "0.1.0", BUGS), 0);
  assert.match(again.out.join("\n"), /nothing to upgrade/);
});

test("smsai upgrade refuses a downgrade, and a project that is not set up", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  const none = io();
  assert.equal(runUpgrade(["--project", fx.dir], none.io, "1.0.0"), 1);
  assert.match(none.err.join("\n"), /not set up/);
  assert.equal((await fx.cli("setup")).code, 0);
  pinProjectVersion(fx.dir, "2.0.0");
  const d = io();
  assert.equal(runUpgrade(["--project", fx.dir], d.io, "1.0.0"), 1);
  assert.match(d.out.join("\n"), /REFUSED: .*Install 2\.0\.0 or later/);
});

test("the view names the run in progress and what a major upgrade does to it", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  pinProjectVersion(fx.dir, "0.0.0");
  fx.write(".smsai/tasks.json", JSON.stringify({ schema: 1, next: 2, tasks: [{ id: "T-0001", request: "x", status: "running", run: "run-T-0001", created: NOW, updated: NOW }] }));
  fx.write(".smsai/runs/run-T-0001/attempts.json", JSON.stringify({ schema: 1, started_with: { smsai_version: "0.0.0", schemas: {} } }));
  const v = io();
  runUpgrade(["--project", fx.dir], v.io, "1.0.0");
  assert.match(v.out.join("\n"), /run run-T-0001 \(started on 0\.0\.0\) STOPS: finish it on that version or abort it/);
});

test("host settings entries are marked: allow added loosens, deny added tightens", () => {
  assert.equal(classifyEntry({ op: "create", target: '.claude/settings.json permissions.allow "Bash(x:*)"' }), "loosening");
  assert.equal(classifyEntry({ op: "remove", target: '.claude/settings.json permissions.allow "Bash(x:*)"' }), "tightening");
  assert.equal(classifyEntry({ op: "create", target: '.claude/settings.json permissions.deny "Bash(y:*)"' }), "tightening");
  assert.equal(classifyEntry({ op: "remove", target: '.claude/settings.json permissions.deny "Bash(y:*)"' }), "loosening");
  assert.equal(classifyEntry({ op: "create", target: ".claude/settings.json sandbox.enabled" }), "other");
});
