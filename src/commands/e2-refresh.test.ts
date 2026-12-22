// `smsai init --refresh` / `--rebuild` and the branch pattern fact, through the real CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, git, snapshot, SAMPLE_PROJECT, type Fx } from "./fixture.ts";

interface Refresh {
  ok: boolean; mode: string; sha256: string; facts_changed: boolean; confirmation: string; scope: unknown;
  changes: Array<{ list: string; change: string; label: string; source: string }>;
  map: { parsed: string[]; reused: number; removed: string[]; changed: boolean };
}

const pkg = (name: string, scripts: Record<string, string> = {}): string => JSON.stringify({ name, version: "1.0.0", scripts }, null, 2) + "\n";
const MONO: Record<string, string> = {
  ...SAMPLE_PROJECT,
  "packages/a/package.json": pkg("pkg-a", { test: "node --test" }),
  "packages/a/src/index.js": "import { b } from '../../b/src/index.js';\nexport const a = b;\n",
  "packages/b/package.json": pkg("pkg-b", { test: "node --test" }),
  "packages/b/src/index.js": "export const b = 1;\n",
  "packages/c/package.json": JSON.stringify({ name: "pkg-c", dependencies: { "pkg-a": "*" }, scripts: { test: "node --test" } }, null, 2) + "\n",
  "packages/c/src/index.js": "export const c = 1;\n",
};

async function confirmed(files: Record<string, string> = MONO): Promise<Fx> {
  const fx = fixture(files);
  assert.equal((await fx.cli("setup")).code, 0);
  const scan = await fx.json<{ sha256: string }>("init", "--scan");
  const c = await fx.cli("init", "--confirm", "--hash", scan.sha256);
  assert.equal(c.code, 0, c.out + c.err);
  return fx;
}
const read = (fx: Fx, rel: string): string => readFileSync(join(fx.dir, rel), "utf8");

test("refresh: nothing changed -> no byte changes anywhere and confirmation intact", async () => {
  const fx = await confirmed();
  const before = snapshot(fx.dir);
  const r = await fx.json<Refresh>("init", "--refresh");
  assert.equal(r.facts_changed, false);
  assert.equal(r.confirmation, "intact");
  assert.deepEqual(r.changes, []);
  assert.equal(r.map.parsed.length, 0);
  assert.ok(r.map.reused >= 4);
  assert.deepEqual(snapshot(fx.dir), before);
  const text = await fx.cli("init", "--refresh");
  assert.match(text.out, /facts unchanged/);
  assert.match(text.out, /confirmation intact/);
});

test("refresh: a changed package manifest changes only that package's facts and requires re-confirmation", async () => {
  const fx = await confirmed();
  const factsBefore = JSON.parse(read(fx, ".smsai/facts.json")) as { commands: Array<{ source: string; value: { name: string } }> };
  const confirmFile = read(fx, ".smsai/facts-confirmed.json");
  fx.write("packages/b/package.json", pkg("pkg-b", { test: "node --test", lint: "eslint ." }));
  const r = await fx.json<Refresh>("init", "--refresh");
  assert.equal(r.facts_changed, true);
  assert.equal(r.confirmation, "re-confirmation-required");
  assert.ok(r.changes.length > 0);
  for (const c of r.changes) assert.ok(c.source.startsWith("packages/b/"), `unexpected change outside packages/b: ${c.source}`);
  assert.ok(r.changes.some((c) => c.change === "added" && c.list === "commands" && c.label.includes("lint")));
  const after = JSON.parse(read(fx, ".smsai/facts.json")) as typeof factsBefore;
  const bytesOf = (f: typeof factsBefore, p: string): string => JSON.stringify(f.commands.filter((c) => c.source.startsWith(p)));
  assert.equal(bytesOf(after, "packages/a/"), bytesOf(factsBefore, "packages/a/"));
  assert.equal(bytesOf(after, "packages/c/"), bytesOf(factsBefore, "packages/c/"));
  assert.equal(read(fx, ".smsai/facts-confirmed.json"), confirmFile, "refresh never rewrites the confirmation record");
  // the old confirmation no longer matches: the hash it names is not the current facts
  assert.notEqual((JSON.parse(confirmFile) as { facts_sha256: string }).facts_sha256, r.sha256);
  const text = await fx.cli("init", "--refresh");
  assert.match(text.out, /facts unchanged/, "a second refresh finds nothing new");
  assert.match(text.out, /facts are not confirmed|re-confirmation required/);
  // and confirming the new hash works
  assert.equal((await fx.cli("init", "--confirm", "--hash", r.sha256)).code, 0);
  assert.equal((await fx.json<Refresh>("init", "--refresh")).confirmation, "intact");
});

test("refresh: a packages depending on a changed package are refreshed too", async () => {
  const fx = await confirmed();
  fx.write("packages/a/package.json", pkg("pkg-a", { test: "node --test", build: "tsc" }));
  const r = await fx.json<Refresh>("init", "--refresh");
  assert.deepEqual(r.scope, ["packages/a", "packages/c"]);
  assert.ok(r.changes.every((c) => c.source.startsWith("packages/a/")), JSON.stringify(r.changes));
});

test("refresh: a changed root manifest refreshes every package", async () => {
  const fx = await confirmed();
  fx.write("package.json", pkg("sample-app", { test: "node -e \"process.exit(0)\"", build: "tsc" }));
  const r = await fx.json<Refresh>("init", "--refresh");
  assert.equal(r.scope, "all");
  assert.equal(r.confirmation, "re-confirmation-required");
});

test("refresh: a hand edit of an unchanged fact survives; rebuild discards it and says so", async () => {
  const fx = await confirmed();
  const path = join(fx.dir, ".smsai/facts.json");
  const facts = JSON.parse(readFileSync(path, "utf8")) as { sourceFolders: Array<{ value: string; source: string }> };
  assert.ok(facts.sourceFolders.length > 0);
  facts.sourceFolders[0]!.value = "custom/**";
  const { writeFileSync } = await import("node:fs");
  writeFileSync(path, JSON.stringify(facts, null, 2) + "\n");
  const edited = read(fx, ".smsai/facts.json");
  const r = await fx.json<Refresh>("init", "--refresh");
  assert.equal(r.facts_changed, false, "an edit with no changed source is not reverted: " + JSON.stringify(r.changes));
  assert.equal(read(fx, ".smsai/facts.json"), edited);

  const rb = await fx.cli("init", "--rebuild");
  assert.equal(rb.code, 0, rb.err);
  assert.match(rb.out, /rebuild done: facts changed/);
  assert.match(rb.out, /rebuild discards: .*hand edits to facts\.json/);
  assert.match(rb.out, /- sourceFolders: custom\/\*\*/);
  assert.match(rb.out, /confirmation intact/, "the rebuilt bytes are the confirmed ones again, since the edit came after confirmation");
  assert.ok(!read(fx, ".smsai/facts.json").includes("custom/**"));
});

test("rebuild: parses every file again, and a refresh afterwards finds nothing", async () => {
  const fx = await confirmed();
  const rb = await fx.json<Refresh>("init", "--rebuild");
  assert.equal(rb.mode, "rebuild");
  assert.ok(rb.map.parsed.length >= 4 && rb.map.reused === 0);
  assert.equal(rb.facts_changed, false, "same project, same facts");
  assert.equal(rb.confirmation, "intact");
  assert.equal((await fx.json<Refresh>("init", "--refresh")).facts_changed, false);
});

test("refresh: only changed source files are parsed again; removed files leave the cache", async () => {
  const fx = await confirmed();
  fx.write("packages/b/src/index.js", "export const b = 2;\n");
  fx.write("packages/b/src/extra.js", "export const x = 1;\n");
  let r = await fx.json<Refresh>("init", "--refresh");
  assert.deepEqual(r.map.parsed.sort(), ["packages/b/src/extra.js", "packages/b/src/index.js"]);
  assert.equal(r.map.changed, true);
  const { rmSync } = await import("node:fs");
  rmSync(join(fx.dir, "packages/b/src/extra.js"));
  r = await fx.json<Refresh>("init", "--refresh");
  assert.deepEqual(r.map.removed, ["packages/b/src/extra.js"]);
  assert.equal(r.map.parsed.length, 0);
});

test("refresh: no facts yet is a refusal, and nothing outside .smsai is written", async () => {
  const fx = fixture(MONO);
  const before = snapshot(fx.dir);
  const r = await fx.cli("init", "--refresh");
  assert.equal(r.code, 1);
  assert.match(r.out, /smsai init --scan/);
  assert.deepEqual(snapshot(fx.dir), before);
  const rb = await fx.cli("init", "--rebuild");
  assert.equal(rb.code, 0, rb.err);
  const after = snapshot(fx.dir);
  for (const k of Object.keys(after)) if (!(k in before)) assert.ok(k.startsWith(".smsai/"), `wrote outside .smsai: ${k}`);
  for (const k of Object.keys(before)) assert.equal(after[k], before[k], `changed ${k}`);
});

test("refresh and rebuild together are a usage error", async () => {
  const fx = fixture(MONO);
  assert.equal((await fx.cli("init", "--refresh", "--rebuild")).code, 2);
});

test("branch pattern: printed at scan from existing branches; null when none is evident", async () => {
  const fx = fixture(MONO);
  const none = await fx.cli("init", "--scan");
  assert.match(none.out, /branch pattern: none evident/);
  assert.equal(JSON.parse(read(fx, ".smsai/facts.json")).git.branchPattern, null);
  for (const b of ["feature/PROJ-1-add-login", "feature/PROJ-2-fix-cache"]) git(fx.dir, "branch", b);
  const r = await fx.cli("init", "--scan");
  assert.match(r.out, /branch pattern: feature\/\{task\}-\{slug\} \(2 of 2 existing branches match/);
  const facts = JSON.parse(read(fx, ".smsai/facts.json")) as { git: { branchPattern: { value: string; status: string; source: string } } };
  assert.equal(facts.git.branchPattern.value, "feature/{task}-{slug}");
  assert.equal(facts.git.branchPattern.status, "detected");
});

test("refresh: a new branch that follows the same pattern does not void confirmation", async () => {
  const fx = fixture(MONO);
  assert.equal((await fx.cli("setup")).code, 0);
  for (const b of ["feature/PROJ-1-add-login", "feature/PROJ-2-fix-cache"]) git(fx.dir, "branch", b);
  const scan = await fx.json<{ sha256: string }>("init", "--scan");
  assert.equal((await fx.cli("init", "--confirm", "--hash", scan.sha256)).code, 0);
  git(fx.dir, "branch", "feature/PROJ-3-new-thing");
  const r = await fx.json<Refresh>("init", "--refresh");
  assert.equal(r.facts_changed, false);
  assert.equal(r.confirmation, "intact");
  git(fx.dir, "branch", "-m", "feature/PROJ-1-add-login", "wip");
  git(fx.dir, "branch", "-m", "feature/PROJ-2-fix-cache", "wip2");
  git(fx.dir, "branch", "-m", "feature/PROJ-3-new-thing", "wip3");
  const r2 = await fx.json<Refresh>("init", "--refresh");
  assert.ok(r2.changes.some((c) => c.list === "git.branchPattern" && c.change === "removed"));
  assert.equal(r2.confirmation, "re-confirmation-required");
});
