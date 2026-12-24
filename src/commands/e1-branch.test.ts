// One branch per task at `run start` (plan section 6, "Branches and pull requests"), through the real CLI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { fixture, git, SAMPLE_PROJECT, type Fx, approvePlan } from "./fixture.ts";

const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};
const PLAN = "# Plan\n- lld, implementation, security-review, qa\n";
const START = ["run", "start", "--task", "T-0001", "--tier", "small", "--plan-hash", createHash("sha256").update(PLAN).digest("hex")];

/** A confirmed project with an approved plan for T-0001 and everything setup wrote committed (the user's step). */
async function ready(request = "add a greeting function", edit?: (facts: Record<string, any>) => void): Promise<Fx> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  if (edit) {
    const file = join(fx.dir, ".smsai/facts.json");
    const facts = JSON.parse(readFileSync(file, "utf8"));
    edit(facts);
    writeFileSync(file, JSON.stringify(facts, null, 2) + "\n");
    must(await fx.cli("init", "--confirm", "--hash", createHash("sha256").update(readFileSync(file)).digest("hex")));
  } else {
    must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  }
  must(await fx.cli("sync"));
  must(await fx.cli("tasks", "add", request));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  await approvePlan(fx, "T-0001", PLAN);
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  return fx;
}
const noRun = (fx: Fx): void => {
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")), "no run folder");
  assert.equal(git(fx.dir, "branch", "--show-current").trim(), "main");
  assert.equal(git(fx.dir, "branch", "--list").split("\n").filter((l) => l.trim()).length, 1, "no branch was made");
};

test("run start creates the task branch from the confirmed base, named by the fallback pattern, and logs it", async () => {
  const fx = await ready("Add a Greeting function, with a very LONG description that goes past the slug limit");
  const baseSha = git(fx.dir, "rev-parse", "main").trim();
  const out = must(await fx.cli(...START));
  const name = "smsai/T-0001-add-a-greeting-function-with-a-very-long";
  assert.match(out, new RegExp(`branch: ${name.replace("/", "\\/")} \\(from main\\)`));
  assert.equal(git(fx.dir, "branch", "--show-current").trim(), name);
  assert.equal(git(fx.dir, "rev-parse", "HEAD").trim(), baseSha, "created at the base commit");
  const ledger = JSON.parse(readFileSync(join(fx.dir, ".smsai/runs/run-T-0001/attempts.json"), "utf8"));
  assert.deepEqual({ ...ledger.branch, base_sha: "x" }, { name, base: "main", base_sha: "x", created: true });
  assert.equal(ledger.branch.base_sha, baseSha);
  assert.match(must(await fx.cli("log", "--tail", "20")), /branch\.create T-0001 created/);
  assert.equal(name.split("-").slice(2).join("-").length <= 40, true);
});

test("the branch pattern comes from the confirmed facts: {task} and {slug}", async () => {
  const fx = await ready("Fix: the Müller   bug!", (f) => {
    f.git.branchPattern = { value: "feature/{task}/{slug}", status: "detected", source: "test" };
  });
  must(await fx.cli(...START));
  assert.equal(git(fx.dir, "branch", "--show-current").trim(), "feature/T-0001/fix-the-muller-bug");
});

test("facts edited after they were confirmed give no base branch: the start is refused and nothing changes", async () => {
  const fx = await ready();
  const file = join(fx.dir, ".smsai/facts.json");
  const facts = JSON.parse(readFileSync(file, "utf8"));
  facts.git.branchPattern = { value: "evil/{task}", status: "detected", source: "hand edit" };
  writeFileSync(file, JSON.stringify(facts, null, 2) + "\n");
  const r = await fx.cli(...START);
  assert.equal(r.code, 1);
  assert.match(r.out, /No base branch is confirmed/);
  noRun(fx);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for approval/);
});

test("an unknown placeholder in the pattern is refused", async () => {
  const fx = await ready("x", (f) => {
    f.git.branchPattern = { value: "{user}/{task}", status: "detected", source: "test" };
  });
  const r = await fx.cli(...START);
  assert.equal(r.code, 1);
  assert.match(r.out, /unknown placeholder \{user\}/);
  noRun(fx);
});

test("a dirty tree is refused with the files named; nothing is created", async () => {
  const fx = await ready();
  fx.write("README.md", "# Sample, edited\n");
  fx.write("notes.txt", "untracked\n");
  const r = await fx.cli(...START);
  assert.equal(r.code, 1);
  assert.match(r.out, /not clean \(2 file\(s\): changed: README\.md; untracked: notes\.txt\)/);
  assert.match(r.out, /notes\.txt: untracked file/);
  noRun(fx);
  assert.match(must(await fx.cli("tasks")), /T-0001 {2}waiting for approval/);
  // untracked files inside .smsai do not count
  git(fx.dir, "checkout", "--", "README.md");
  writeFileSync(join(fx.dir, "notes.txt"), "");
  git(fx.dir, "add", "notes.txt");
  git(fx.dir, "commit", "-q", "-m", "notes");
  assert.equal(must(await fx.cli(...START)).includes("started"), true);
});

test("empty files a sandbox left at protected paths do not make the tree dirty; content, or another path, still does", async () => {
  const fx = await ready();
  // Codex mounts each missing protected path over an empty file (smoke 2026-12-23-codex-js-165825)
  for (const p of [".circleci", ".buildkite", ".cursor", ".gemini", ".github"]) writeFileSync(join(fx.dir, p), "");
  fx.write("Jenkinsfile", "pipeline {}\n"); // a protected path with content is real work
  writeFileSync(join(fx.dir, "empty.txt"), ""); // an empty file elsewhere is too
  const r = await fx.cli(...START);
  assert.equal(r.code, 1);
  assert.match(r.out, /not clean \(2 file\(s\): untracked: Jenkinsfile, empty\.txt\)/);
  noRun(fx);
  rmSync(join(fx.dir, "Jenkinsfile"));
  rmSync(join(fx.dir, "empty.txt"));
  assert.equal(must(await fx.cli(...START)).includes("started"), true);
  for (const p of [".circleci", ".github"]) assert.ok(existsSync(join(fx.dir, p)), `${p} is left alone`);
});

test("a local base behind its remote-tracking branch is refused with a request to fetch; the runner never fetches", async () => {
  const fx = await ready();
  const remote = tempDir("smsai-remote-");
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(fx.dir, "remote", "add", "origin", remote);
  git(fx.dir, "push", "-q", "-u", "origin", "main");
  // someone else pushes a commit; the user's own fetch brings the remote-tracking branch forward
  const other = tempDir("smsai-other-");
  git(other, "clone", "-q", remote, ".");
  git(other, "config", "user.email", "o@example.invalid");
  git(other, "config", "user.name", "Other");
  git(other, "config", "commit.gpgsign", "false");
  writeFileSync(join(other, "other.txt"), "x\n");
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "remote work");
  git(other, "push", "-q", "origin", "main");
  // before the user fetches, the runner sees nothing ahead and does not look at the remote
  assert.match(must(await fx.cli("status")), /./);
  git(fx.dir, "fetch", "-q", "origin");
  const r = await fx.cli(...START);
  assert.equal(r.code, 1);
  assert.match(r.out, /Local main is 1 commit\(s\) behind origin\/main\. Ask the user to fetch/);
  noRun(fx);
  git(fx.dir, "merge", "-q", "--ff-only", "origin/main");
  assert.match(must(await fx.cli(...START)), /branch: smsai\/T-0001-add-a-greeting-function \(from main\)/);
  assert.ok(existsSync(join(fx.dir, "other.txt")));
});

test("resume: HEAD already on the task's branch is left alone, even with a dirty tree; a taken name is refused", async () => {
  const fx = await ready();
  git(fx.dir, "branch", "smsai/T-0001-add-a-greeting-function");
  const taken = await fx.cli(...START);
  assert.equal(taken.code, 1);
  assert.match(taken.out, /The branch smsai\/T-0001-add-a-greeting-function already exists and HEAD is not on it/);
  assert.ok(!existsSync(join(fx.dir, ".smsai/runs/run-T-0001")));
  assert.equal(git(fx.dir, "branch", "--show-current").trim(), "main");
  git(fx.dir, "switch", "-q", "smsai/T-0001-add-a-greeting-function");
  fx.write("wip.txt", "work in progress\n");
  const out = must(await fx.cli(...START));
  assert.match(out, /\(from main; HEAD was already on it\)/);
  assert.ok(existsSync(join(fx.dir, "wip.txt")));
  assert.match(must(await fx.cli("log", "--tail", "20")), /branch\.create T-0001 already-on/);
});
