// G3: doctor reports user skills that are not loaded; skill add/remove sync the host files; committed mode keeps the runner's
// records out of git through a generated .smsai/.gitignore that uninstall removes. All through the real CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { fixture, git, snapshot, SAMPLE_PROJECT } from "./fixture.ts";

const SKILL = `---json
{
  "schema": 1,
  "name": "api-conventions",
  "description": "Use when changing the in-house API conventions: naming, error envelopes, pagination and versioning rules the team agreed on for every service endpoint.",
  "version": "1.0.0",
  "owner": "team",
  "triggers": { "keywords": ["api"], "paths": [] }
}
---
# api-conventions

## Rules
- Keep handlers thin.
`;
const src = (): string => {
  const p = join(tempDir(), "api-conventions.md");
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, SKILL);
  return p;
};
const sha = async (fx: ReturnType<typeof fixture>, p: string): Promise<string> => (await fx.json<{ sha256: string }>("skill", "check", p, "--json")).sha256;
const agent = (dir: string, id: string): string => readFileSync(join(dir, ".claude", "agents", `smsai-${id}.md`), "utf8");

test("G3 skill add/remove run sync: host files and only that role's skill list change; doctor warns on a changed skill", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  const p = src();
  const hash = await sha(fx, p);
  const dev2Before = agent(fx.dir, "dev-2");
  const add = await fx.cli("skill", "add", p, "--role", "dev-1", "--hash", hash);
  assert.equal(add.code, 0, add.out + add.err);
  assert.match(add.out, /create \.claude\/skills\/smsai-api-conventions\/SKILL\.md/);
  assert.ok(existsSync(join(fx.dir, ".claude/skills/smsai-api-conventions/SKILL.md")));
  assert.match(agent(fx.dir, "dev-1"), /smsai-api-conventions/);
  assert.equal(agent(fx.dir, "dev-2"), dev2Before, "another role's definition is untouched");
  const d1 = await fx.cli("doctor");
  assert.equal(d1.code, 0, d1.out);

  // a hand edit of the stored skill: not loaded, doctor warns (exit unchanged by the warning alone)
  writeFileSync(join(fx.dir, ".smsai/skills/project/api-conventions/SKILL.md"), SKILL + "- extra\n");
  const d = await fx.cli("doctor", "--json");
  const j = JSON.parse(d.out);
  const f = j.findings.find((x: { source: string }) => x.source === "skills");
  assert.equal(f.severity, "warn");
  assert.match(f.message, /changed since it was added/);
  assert.ok(!j.findings.some((x: { source: string; severity: string }) => x.source === "skills" && x.severity === "stop"));
  // missing
  const rm = await fx.cli("skill", "remove", "api-conventions");
  assert.equal(rm.code, 0, rm.out + rm.err);
  assert.equal(existsSync(join(fx.dir, ".claude/skills/smsai-api-conventions")), false, "sync removed the host copy");
  assert.doesNotMatch(agent(fx.dir, "dev-1"), /smsai-api-conventions/);
  assert.equal(agent(fx.dir, "dev-2"), dev2Before);
  assert.equal((await fx.cli("doctor")).code, 0);
});

test("G3 doctor: a recorded user skill whose folder is gone is a warning naming it", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  assert.equal((await fx.cli("setup")).code, 0);
  const p = src();
  assert.equal((await fx.cli("skill", "add", p, "--role", "dev-1", "--hash", await sha(fx, p))).code, 0);
  const { rmSync } = await import("node:fs");
  rmSync(join(fx.dir, ".smsai/skills/project/api-conventions"), { recursive: true });
  const j = JSON.parse((await fx.cli("doctor", "--json")).out);
  assert.ok(j.findings.some((x: { source: string; message: string }) => x.source === "skills" && /is missing/.test(x.message)));
});

test("G3 committed mode: runs, plans and the runner's records are ignored by a generated .smsai/.gitignore; uninstall restores the tree", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  const before = snapshot(fx.dir);
  const statusBefore = git(fx.dir, "status", "--porcelain");
  assert.equal((await fx.cli("setup")).code, 0);
  assert.equal(readFileSync(join(fx.dir, ".smsai/.gitignore"), "utf8").includes("/plans/"), true);
  fx.write(".smsai/plans/abc.md", "plan\n");
  fx.write(".smsai/runs/R-1/state.json", "{}\n");
  fx.write(".smsai/tasks.json", "[]\n");
  // what a user was shown and the per-clone id counter (smoke 182812 left these untracked)
  fx.write(".smsai/views.json", "{}\n");
  fx.write(".smsai/views/abc.md", "view\n");
  fx.write(".smsai/doc-counters.json", "{}\n");
  const st = git(fx.dir, "status", "--porcelain", "-uall");
  for (const hidden of [".smsai/plans/", ".smsai/runs/", ".smsai/tasks.json", ".smsai/views.json", ".smsai/views/", ".smsai/doc-counters.json"]) assert.ok(!st.includes(hidden), `${hidden} shown: ${st}`);
  assert.ok(st.includes(".smsai/smsai.json"), "the committed config is visible");
  assert.ok(st.includes(".smsai/.gitignore"));
  const d0 = await fx.cli("doctor");
  assert.equal(d0.code, 0, d0.out);
  // a hand edit of the ignore file is reported, not silently replaced
  writeFileSync(join(fx.dir, ".smsai/.gitignore"), "/plans/\n");
  assert.equal((await fx.cli("doctor")).code, 1);
  writeFileSync(join(fx.dir, ".smsai/.gitignore"), readFileSync(join(fx.dir, ".smsai/.gitignore"), "utf8"));
  assert.equal((await fx.cli("sync", "--overwrite", ".smsai/.gitignore")).code, 0);
  assert.equal((await fx.cli("doctor")).code, 0);
  // uninstall: runner records the user made are not SMSAI's files; remove them first as the run would at accept
  const { rmSync } = await import("node:fs");
  for (const p of [".smsai/plans", ".smsai/runs", ".smsai/tasks.json", ".smsai/views.json", ".smsai/views", ".smsai/doc-counters.json"]) rmSync(join(fx.dir, p), { recursive: true });
  assert.equal((await fx.cli("uninstall")).code, 0);
  assert.deepEqual(snapshot(fx.dir), before);
  assert.equal(git(fx.dir, "status", "--porcelain"), statusBefore);
});

test("G3 local mode: no .smsai/.gitignore (the whole folder is excluded); switching to committed adds it, switching back removes it", async () => {
  const fx = fixture(SAMPLE_PROJECT);
  const before = snapshot(fx.dir);
  assert.equal((await fx.cli("setup", "--mode", "local")).code, 0);
  assert.equal(existsSync(join(fx.dir, ".smsai/.gitignore")), false);
  assert.equal((await fx.cli("setup", "--mode", "committed")).code, 0);
  assert.equal(existsSync(join(fx.dir, ".smsai/.gitignore")), true);
  assert.equal((await fx.cli("setup", "--mode", "local")).code, 0);
  assert.equal(existsSync(join(fx.dir, ".smsai/.gitignore")), false);
  assert.equal((await fx.cli("uninstall")).code, 0);
  assert.deepEqual(snapshot(fx.dir), before);
});
