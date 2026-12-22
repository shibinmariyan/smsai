// Check-command script pins (plan section 8 item 10; decision 2026-12-21): which scripts a command runs, the run-start pin,
// the approval pin of a project request, and the user's acceptance of a change for one run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig } from "../config/index.ts";
import type { Layer, PolicyFile } from "../policy/layers.ts";
import { tempDir } from "../test-support/tmp.ts";
import { runDirOf, type CheckScriptSupport } from "../run/context.ts";
import { stageStart } from "../run/index.ts";
import { doc, fixture, must, record, refused, startRun, submit } from "../run/r-gaps-support.ts";
import { CHECK_SCRIPTS_FILE, CHECK_SCRIPTS_SUBJECT, scriptProtectionIssues, scriptTargets, scriptsHash, shellSegments } from "./check-scripts.ts";

function project(files: Record<string, string>): string {
  const dir = tempDir("smsai-cs-");
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}
const paths = (dir: string, cmd: string): string[] => scriptTargets(dir, cmd).map((t) => `${t.path}${t.sha256 === null ? " (missing)" : ""}`);

test("plan item 10: the scripts a command names are found; programs on PATH name none", () => {
  const dir = project({
    "package.json": JSON.stringify({ scripts: { test: "node --test", pretest: "tsc", lint: "eslint .", build: "tsc" } }),
    "scripts/gate.mjs": "process.exit(0)",
    "tools/check.sh": "true",
    Makefile: "check:\n\ttrue\n",
  });
  assert.deepEqual(paths(dir, "npm test"), ["package.json#scripts.pretest", "package.json#scripts.test"]);
  assert.deepEqual(paths(dir, "npm run lint"), ["package.json#scripts.lint"]);
  assert.deepEqual(paths(dir, "npm run --silent lint"), ["package.json#scripts.lint"]);
  assert.deepEqual(paths(dir, "pnpm lint"), ["package.json#scripts.lint"]);
  assert.deepEqual(paths(dir, "yarn run build"), ["package.json#scripts.build"]);
  assert.deepEqual(paths(dir, "npm run typecheck"), ["package.json#scripts.typecheck (missing)"]);
  assert.deepEqual(paths(dir, "pnpm install"), []); // not a script of the project
  assert.deepEqual(paths(dir, "node scripts/gate.mjs"), ["scripts/gate.mjs"]);
  assert.deepEqual(paths(dir, "/usr/bin/node --no-warnings scripts/gate.mjs"), ["scripts/gate.mjs"]);
  assert.deepEqual(paths(dir, "python -m pytest"), []);
  assert.deepEqual(paths(dir, "./tools/check.sh"), ["tools/check.sh"]);
  assert.deepEqual(paths(dir, "make check"), ["Makefile"]);
  assert.deepEqual(paths(dir, "eslint ."), []);
  assert.deepEqual(paths(dir, "bash ../outside.sh"), []); // outside the project: not one of its scripts
});

test("plan item 10: the hash changes with the named script only", () => {
  const dir = project({ "package.json": JSON.stringify({ scripts: { lint: "eslint .", build: "tsc" } }) });
  const before = scriptsHash(scriptTargets(dir, "npm run lint"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { lint: "eslint .", build: "tsc -b" } }));
  assert.equal(scriptsHash(scriptTargets(dir, "npm run lint")), before, "another script changed: same hash");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { lint: "true", build: "tsc -b" } }));
  assert.notEqual(scriptsHash(scriptTargets(dir, "npm run lint")), before);
});

// ---- the gate ---------------------------------------------------------------------------------------------------------

const GATE = (name: "project" | "pack", approved = true): (() => Layer[]) => () => [{
  name,
  policy: { schema: 1, check_commands: [{ name: "gate-one", command: `${process.execPath} scripts/gate.mjs`, gate: "lld", reason: "design rule" }] } as PolicyFile,
  ...(name === "project" ? { approved: () => approved } : {}),
}];

function support(approvedScripts?: string): CheckScriptSupport & { accepted_: Set<string>; shown_: Array<{ ref: string; sha256: string }> } {
  const accepted_ = new Set<string>();
  const shown_: Array<{ ref: string; sha256: string }> = [];
  return {
    accepted_, shown_,
    approvedScripts: () => approvedScripts,
    accepted: (ref, sha256) => accepted_.has(`${ref}|${sha256}`),
    shown: (views) => { for (const v of views) { assert.equal(v.subject, CHECK_SCRIPTS_SUBJECT); shown_.push({ ref: v.ref, sha256: v.sha256 }); } },
  };
}

function lld(fx: ReturnType<typeof fixture>, run: string): { attempt: string; inputs: Array<{ ref: string; sha256: string }> } {
  fx.write("docs/lld/LLD-1.md", doc("LLD-1"));
  const s = must(stageStart(fx.ctx, run, "lld"));
  return { attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })) };
}
const hand = (fx: ReturnType<typeof fixture>, run: string, a: ReturnType<typeof lld>) =>
  submit(fx, run, record(a.attempt, a.inputs, { changed_paths: ["docs/lld/LLD-1.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-1.md" }] }));

test("plan item 10: an unchanged script passes; one changed after run start refuses the gate until the user accepts it", () => {
  const cs = support();
  const fx = fixture(loadTeamConfig(), { policyLayers: GATE("pack"), checkScripts: cs });
  fx.write("scripts/gate.mjs", "process.exit(0)");
  const { run } = startRun(fx);
  const pins = JSON.parse(readFileSync(join(runDirOf(fx.ctx, run), CHECK_SCRIPTS_FILE), "utf8")) as { pins: Record<string, { files: Array<{ path: string }> }> };
  assert.deepEqual(Object.values(pins.pins)[0]!.files.map((f) => f.path), ["scripts/gate.mjs"]);

  const a = lld(fx, run);
  fx.write("scripts/gate.mjs", "/* an agent made the gate pass */ process.exit(0)");
  const r = hand(fx, run, a);
  refused(r, "handoff.rejected.check-scripts");
  assert.match(r.message.text, /pack policy's check gate-one did not run at the lld gate: the script it runs changed after the run started \(scripts\/gate\.mjs\)/);
  assert.match(r.message.text, /smsai approve check-scripts run-\S+:\S+ --hash [0-9a-f]{64}\./);
  assert.doesNotMatch(r.message.text, /approval-view/, "a pack entry has no request to approve again");
  assert.equal(cs.shown_.length, 1, "the refusal is the view the acceptance needs");
  assert.equal(readdirChecks(fx, run), 0, "the check did not run");

  cs.accepted_.add(`${cs.shown_[0]!.ref}|${cs.shown_[0]!.sha256}`);
  must(hand(fx, run, a));

  // A further change needs another acceptance.
  const fx2 = fixture(loadTeamConfig(), { policyLayers: GATE("pack"), checkScripts: cs });
  fx2.write("scripts/gate.mjs", "process.exit(0)");
  const r2 = startRun(fx2);
  const a2 = lld(fx2, r2.run);
  fx2.write("scripts/gate.mjs", "process.exit(0) // edited");
  refused(hand(fx2, r2.run, a2), "handoff.rejected.check-scripts");
});

test("plan item 10: a project request pins the scripts it was approved with, and a run without a pin needs that approval", () => {
  // Approved at other scripts, pinned at the current ones at run start: the approval pin refuses it.
  const stale = support("0".repeat(64));
  const fx = fixture(loadTeamConfig(), { policyLayers: GATE("project"), checkScripts: stale });
  fx.write("scripts/gate.mjs", "process.exit(0)");
  const { run } = startRun(fx);
  const r = hand(fx, run, lld(fx, run));
  refused(r, "handoff.rejected.check-scripts");
  assert.match(r.message.text, /the script it runs is not the one the user approved/);
  assert.match(r.message.text, /smsai approval-view \S+` and approves the request again/);

  // Approved at the current scripts: passes.
  const fx2 = fixture(loadTeamConfig(), { policyLayers: GATE("project"), checkScripts: support() });
  fx2.write("scripts/gate.mjs", "process.exit(0)");
  const good = scriptsHash(scriptTargets(fx2.dir, `${process.execPath} scripts/gate.mjs`));
  const fx3 = fixture(loadTeamConfig(), { policyLayers: GATE("project"), checkScripts: support(good) });
  fx3.write("scripts/gate.mjs", "process.exit(0)");
  const r3 = startRun(fx3);
  must(hand(fx3, r3.run, lld(fx3, r3.run)));

  // A check command added after the run started has no run-start pin; with no scripts in its approval it is refused, never run unpinned.
  let added = false;
  const later = (): Layer[] => (added ? GATE("project")() : [{ name: "project", policy: { schema: 1 } as PolicyFile, approved: () => true }]);
  const fx4 = fixture(loadTeamConfig(), { policyLayers: later, checkScripts: support() });
  fx4.write("scripts/gate.mjs", "process.exit(0)");
  const r4 = startRun(fx4);
  added = true;
  const x4 = hand(fx4, r4.run, lld(fx4, r4.run));
  refused(x4, "handoff.rejected.check-scripts");
  assert.match(x4.message.text, /it was added after the run started, so its script was never pinned/);
});

function readdirChecks(fx: ReturnType<typeof fixture>, run: string): number {
  const d = join(runDirOf(fx.ctx, run), "checks");
  return existsSync(d) ? readdirSync(d).length : 0;
}

test("plan item 10: script text is split into commands, substitutions included", () => {
  assert.deepEqual(shellSegments("tsc -b && node --test || echo failed; eslint . | tee out"), ["tsc -b", "node --test", "echo failed", "eslint .", "tee out"]);
  assert.deepEqual(shellSegments("echo $(printenv) `git push`"), ["echo", "printenv", "git push"]);
  assert.deepEqual(shellSegments("#!/bin/sh\n# a comment\nset -e\nif true; then\n  make\nfi\n"), ["set -e", "if true", "make"]);
});

test("plan item 10: a command in the scripts that the core protections refuse is found; ordinary scripts pass", () => {
  const dir = project({
    "package.json": JSON.stringify({ scripts: { test: "tsc && node --test", lint: "eslint . && printenv", leak: "echo $(env)" } }),
    "tools/check.sh": "#!/bin/sh\nset -e\nnpm test\ngit push --force origin main\n",
  });
  assert.deepEqual(scriptProtectionIssues(dir, "npm test"), []);
  assert.deepEqual(scriptProtectionIssues(dir, "npm run lint").map((i) => [i.path, i.segment]), [["package.json#scripts.lint", "printenv"]]);
  assert.deepEqual(scriptProtectionIssues(dir, "npm run leak").map((i) => i.segment), ["env"]);
  assert.deepEqual(scriptProtectionIssues(dir, "./tools/check.sh").map((i) => [i.path, i.segment]), [["tools/check.sh", "git push --force origin main"]]);
  const sets = project({ "package.json": JSON.stringify({ scripts: { a: "set -euo pipefail && tsc", b: "set -o pipefail; node --test", c: "set" } }) });
  assert.deepEqual(scriptProtectionIssues(sets, "npm run a"), []);
  assert.deepEqual(scriptProtectionIssues(sets, "npm run b"), []);
  assert.deepEqual(scriptProtectionIssues(sets, "npm run c").map((i) => i.segment), ["set"], "plain set prints every variable");
});

test("plan item 10: at the gate a script that runs a protected command is refused and nothing runs", () => {
  const fx = fixture(loadTeamConfig(), { policyLayers: () => [{ name: "pack", policy: { schema: 1, check_commands: [{ name: "lint", command: "npm run lint", gate: "lld", reason: "r" }] } as PolicyFile }], checkScripts: support() });
  fx.write("package.json", JSON.stringify({ scripts: { lint: "eslint . && printenv" } }));
  const { run } = startRun(fx);
  const r = hand(fx, run, lld(fx, run));
  refused(r, "handoff.rejected.check-command");
  assert.match(r.message.text, /was refused \(package\.json#scripts\.lint runs "printenv"/);
  assert.equal(readdirChecks(fx, run), 0);
});
