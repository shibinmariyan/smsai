import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { git, createBranch, trialMerge, commitWithHooksOff, stagedAddedLines, statusPorcelain } from "../git/git.ts";
import { runCheck, verifyCheckEvidence, toArgv, CheckError } from "./check.ts";
import { scanLines, scanFiles, scanAddedLines, formatFindings } from "./secret-scan.ts";
import { scanDebugCode } from "./debug-scan.ts";
import { stagedTreeHash, commitTreeHash } from "./tree-hash.ts";
import { commitGate, findCommitForClearance } from "./commit-gate.ts";
import { writePrDescription } from "./pr-description.ts";

function makeRepo(): { repo: string; hooks: string; msg: string } {
  const root = tempDir("smsai-gates-");
  const repo = join(root, "repo");
  const hooks = join(root, "empty-hooks");
  mkdirSync(repo);
  mkdirSync(hooks);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.name", "T"]);
  git(repo, ["config", "user.email", "t@example.com"]);
  git(repo, ["config", "commit.gpgsign", "false"]); // test repos only: independent of the developer's signing setup
  writeFileSync(join(repo, "a.txt"), "one\n");
  git(repo, ["add", "-A"]);
  git(repo, ["-c", `core.hooksPath=${hooks}`, "commit", "-q", "--no-verify", "-m", "base"]);
  const msg = join(root, "msg.txt");
  writeFileSync(msg, "task commit\n");
  return { repo, hooks, msg };
}
const stage = (repo: string, f: string, content: string): void => {
  mkdirSync(join(repo, f, ".."), { recursive: true });
  writeFileSync(join(repo, f), content);
  git(repo, ["add", "-f", "--", f]);
};
const gateInput = (r: ReturnType<typeof makeRepo>, hash: string, extra: object = {}) => ({
  repo: r.repo, clearedTreeHash: hash, exclusions: [] as string[], mode: "committed" as const,
  generatedLockPaths: [] as string[], messageFile: r.msg, emptyHooksDir: r.hooks, ...extra,
});

test("R41: output is bounded (head+tail), full record and log in checks/, tail capped", async () => {
  const dir = tempDir();
  const res = await runCheck({
    projectDir: dir, runDir: dir, id: "chk-big", home: dir, maxOutputBytes: 2000,
    command: [process.execPath, "-e", "for(let i=0;i<10000;i++)console.log('line '+i); process.exitCode=1"],
  });
  assert.equal(res.record.exitCode, 1);
  assert.equal(res.record.truncated, true);
  const log = readFileSync(res.record.outputPath, "utf8");
  assert.ok(log.length < 2400, `log ${log.length}`);
  assert.match(log, /line 0\n/);
  assert.match(log, /line 9999\n/);
  assert.match(log, /bytes omitted/);
  assert.ok(res.tail.split("\n").length <= 40);
  assert.equal(JSON.parse(readFileSync(res.recordPath, "utf8")).id, "chk-big");
});

test("R41: check runs with a cleared environment and no shell", async () => {
  const dir = tempDir();
  process.env["SMSAI_TEST_SECRET"] = "should-not-leak";
  const res = await runCheck({
    projectDir: dir, runDir: dir, id: "chk-env", home: "/nonexistent-home", env: { CI: "1" },
    command: [process.execPath, "-e", "console.log(JSON.stringify(process.env))"],
  });
  delete process.env["SMSAI_TEST_SECRET"];
  const env = JSON.parse(readFileSync(res.record.outputPath, "utf8").trim().split("\n").at(-1)!);
  // macOS adds __CF_USER_TEXT_ENCODING (the user id and text encoding, not a secret) to every process it starts.
  const osAdded = process.platform === "darwin" ? ["__CF_USER_TEXT_ENCODING"] : [];
  assert.deepEqual(Object.keys(env).filter((k) => ![...osAdded, "PATH", "HOME", "LANG", "CI", "PWD", "SHLVL", "_", "OLDPWD"].includes(k)), []);
  assert.equal(env.HOME, "/nonexistent-home");
  assert.equal(env.SMSAI_TEST_SECRET, undefined);
  assert.throws(() => toArgv("npm test | tee out"), CheckError);
  assert.throws(() => toArgv("echo $HOME"), CheckError);
  assert.throws(() => toArgv([]), CheckError);
  assert.deepEqual(toArgv("npm test"), ["npm", "test"]);
});

test("R47: only a passing recorded check is evidence; fail, timeout, not runnable and missing are not", async () => {
  const dir = tempDir();
  const ok = await runCheck({ projectDir: dir, runDir: dir, id: "ok", home: dir, command: [process.execPath, "-e", "0"] });
  assert.equal(verifyCheckEvidence(dir, "ok").ok, true);
  await runCheck({ projectDir: dir, runDir: dir, id: "fail", home: dir, command: [process.execPath, "-e", "process.exit(3)"] });
  assert.match(verifyCheckEvidence(dir, "fail").reason!, /exit code 3/);
  const t = await runCheck({ projectDir: dir, runDir: dir, id: "hang", home: dir, timeoutMs: 300, command: [process.execPath, "-e", "setInterval(()=>{},1000)"] });
  assert.equal(t.record.timedOut, true);
  assert.match(verifyCheckEvidence(dir, "hang").reason!, /timed out/);
  await runCheck({ projectDir: dir, runDir: dir, id: "nope", home: dir, command: ["definitely-not-a-program-xyz"] });
  assert.match(verifyCheckEvidence(dir, "nope").reason!, /not runnable/);
  assert.match(verifyCheckEvidence(dir, "never").reason!, /no check record/);
  assert.equal(verifyCheckEvidence(dir, "../x").ok, false);
  await assert.rejects(runCheck({ projectDir: dir, runDir: dir, id: "ok", home: dir, command: ["true"] }), /never overwritten/);
  assert.equal(ok.record.truncated, false);
});

test("R22: secrets are found by file, line and kind without the value", () => {
  const key = "AKIA" + "QWERTYUIOPASDFGH";
  const gh = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
  const text = [
    `const k = "${key}";`,
    `token = "${gh}"`,
    "-----BEGIN RSA PRIVATE KEY-----",
    "const url = 'postgres://app:Sup3rS3cretPw@db.internal:5432/app';",
    "password = \"hunter2hunter2\"",
    "const ok = process.env.API_TOKEN;",
    "api_key = os.environ['API_KEY']",
    "password = \"${DB_PASSWORD}\"",
  ].join("\n");
  const findings = scanLines("src/x.ts", text.split("\n").map((t, i) => ({ line: i + 1, text: t })));
  assert.deepEqual(findings.map((f) => `${f.line}:${f.kind}`), [
    "1:aws-access-key", "2:github-token", "3:private-key", "4:url-credentials", "5:secret-assignment",
  ]);
  const report = JSON.stringify(findings) + formatFindings(findings).join("\n");
  for (const v of [key, gh, "Sup3rS3cretPw", "hunter2hunter2"]) assert.ok(!report.includes(v), `report leaks ${v}`);
});

test("R22: a real-looking value in a template is a finding, a placeholder is not; value never reported", () => {
  const root = tempDir();
  writeFileSync(join(root, ".env.example"), "DB_PASSWORD=Zq8!vN3rT7xLp2Wd\nAPI_KEY=your-api-key-here\nSECRET_TOKEN=\nSTRIPE_SECRET=<stripe secret>\nNAME=bob\n");
  const { findings } = scanFiles(root, [".env.example"]);
  assert.deepEqual(findings.map((f) => [f.file, f.line, f.kind]), [[".env.example", 1, "template-real-value"]]);
  assert.ok(!JSON.stringify(findings).includes("Zq8!vN3rT7xLp2Wd"));
  assert.ok(findings[0]!.inTemplate);
});

test("R22: P1 secret files are reported without being read; marks suppress one match until the line changes", () => {
  const root = tempDir();
  writeFileSync(join(root, ".env"), "A=1\n");
  assert.deepEqual(scanFiles(root, [".env"]).findings.map((f) => f.kind), ["secret-file"]);
  const line = 'password = "hunter2hunter2"';
  const [f] = scanLines("t.ts", [{ line: 3, text: line }]);
  assert.ok(f);
  const marks = [{ file: "t.ts", line: 3, hash: f.hash }];
  assert.equal(scanLines("t.ts", [{ line: 3, text: line }], { falsePositives: marks }).length, 0);
  assert.equal(scanLines("t.ts", [{ line: 4, text: line }], { falsePositives: marks }).length, 1);
  assert.equal(scanLines("t.ts", [{ line: 3, text: 'password = "another1value2"' }], { falsePositives: marks }).length, 1);
  assert.deepEqual(scanAddedLines([{ file: "z.py", line: 1, text: "x = 1" }]), []);
});

test("debug scan: added lines only, with file and line", () => {
  const r = makeRepo();
  writeFileSync(join(r.repo, "old.js"), "console.log('old');\n");
  git(r.repo, ["add", "-A"]);
  git(r.repo, ["-c", `core.hooksPath=${r.hooks}`, "commit", "-q", "--no-verify", "-m", "old"]);
  writeFileSync(join(r.repo, "old.js"), "console.log('old');\nconsole.log('new');\n// console.log('c')\ndebugger;\n");
  writeFileSync(join(r.repo, "m.py"), "import pdb\ndef f():\n    print('x')\n    breakpoint()\n# print('c')\n");
  git(r.repo, ["add", "-A"]);
  const found = scanDebugCode(stagedAddedLines(r.repo));
  assert.deepEqual(found.map((f) => `${f.file}:${f.line}:${f.kind}`), [
    "m.py:1:python-debugger", "m.py:3:python-print", "m.py:4:python-debugger", "old.js:2:console-log", "old.js:4:debugger",
  ]);
});

test("R35, R1: tree hash is deterministic, includes mode and content, honours exclusions", () => {
  const r = makeRepo();
  stage(r.repo, "src/b.txt", "b\n");
  stage(r.repo, "docs/index.md", "idx1\n");
  const h1 = stagedTreeHash(r.repo, ["docs/index.md"]).hash;
  assert.equal(stagedTreeHash(r.repo, ["docs/index.md"]).hash, h1);
  stage(r.repo, "docs/index.md", "idx2\n");
  assert.equal(stagedTreeHash(r.repo, ["docs/index.md"]).hash, h1, "excluded file does not change the hash");
  assert.notEqual(stagedTreeHash(r.repo, []).hash, h1);
  stage(r.repo, "src/b.txt", "changed\n");
  assert.notEqual(stagedTreeHash(r.repo, ["docs/index.md"]).hash, h1);
  stage(r.repo, "src/b.txt", "b\n");
  assert.equal(stagedTreeHash(r.repo, ["docs/index.md"]).hash, h1);
  git(r.repo, ["update-index", "--chmod=+x", "src/b.txt"]);
  assert.notEqual(stagedTreeHash(r.repo, ["docs/index.md"]).hash, h1, "mode counts");
});

test("R1, R35: the gate commits the cleared tree and refuses once a file changes after clearance", () => {
  const r = makeRepo();
  stage(r.repo, "src/app.ts", "export const a = 1;\n");
  const cleared = stagedTreeHash(r.repo).hash;
  stage(r.repo, "src/app.ts", "export const a = 2;\n");
  const refused = commitGate(gateInput(r, cleared));
  assert.equal(refused.ok, false);
  assert.ok(!refused.ok && refused.refusals.some((x) => x.code === "tree-hash-mismatch"));
  stage(r.repo, "src/app.ts", "export const a = 1;\n");
  const done = commitGate(gateInput(r, cleared));
  assert.ok(done.ok);
  assert.equal(git(r.repo, ["rev-parse", "HEAD"]).trim(), done.ok && done.sha);
});

test("R35: generated files after clearance do not void it; recovery finds the commit, no duplicate", () => {
  const r = makeRepo();
  stage(r.repo, "src/app.ts", "x\n");
  stage(r.repo, "docs/INDEX.md", "v1\n");
  const excl = ["docs/INDEX.md"];
  const cleared = stagedTreeHash(r.repo, excl).hash;
  stage(r.repo, "docs/INDEX.md", "v2 regenerated\n");
  const res = commitGate(gateInput(r, cleared, { exclusions: excl }));
  assert.ok(res.ok);
  // runner "killed" before recording: recovery
  const found = findCommitForClearance({ repo: r.repo, branch: "main", base: "HEAD~1", clearedTreeHash: cleared, exclusions: excl });
  assert.equal(found, res.ok ? res.sha : null);
  assert.equal(commitTreeHash(r.repo, "HEAD", excl).hash, cleared);
  assert.equal(findCommitForClearance({ repo: r.repo, branch: "main", base: "HEAD~1", clearedTreeHash: "0".repeat(64), exclusions: excl }), null);
  assert.equal(git(r.repo, ["rev-list", "--count", "HEAD"]).trim(), "2");
});

test("R53: the gate refuses .smsai/, generated.lock paths, local docs and the PR description", () => {
  const r = makeRepo();
  stage(r.repo, "src/ok.ts", "ok\n");
  stage(r.repo, ".smsai/config.json", "{}\n");
  stage(r.repo, ".claude/settings.local.json", "{}\n");
  stage(r.repo, "docs/PR_DESCRIPTION.md", "# t\n");
  stage(r.repo, "notes/local/a.md", "a\n");
  const h = stagedTreeHash(r.repo).hash;
  const res = commitGate(gateInput(r, h, { mode: "local", localDocsDir: "notes/local", generatedLockPaths: [".claude/settings.local.json"] }));
  assert.ok(!res.ok);
  const codes = !res.ok ? res.refusals.map((x) => x.code).sort() : [];
  assert.deepEqual(codes, ["generated-lock-path", "local-docs-path", "pr-description", "smsai-path"]);
  assert.equal(git(r.repo, ["rev-list", "--count", "HEAD"]).trim(), "1");
  // local docs are only refused in local mode
  git(r.repo, ["reset", "-q", ".smsai", ".claude", "docs/PR_DESCRIPTION.md"]);
  const h2 = stagedTreeHash(r.repo).hash;
  const committed = commitGate(gateInput(r, h2, { mode: "committed", localDocsDir: "notes/local" }));
  assert.ok(committed.ok);
});

test("R22: the gate refuses a secret in the change (and a secret in a template) without the value", () => {
  const r = makeRepo();
  const tok = "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc";
  stage(r.repo, "src/pay.ts", `const k = "${tok}";\n`);
  stage(r.repo, ".env.example", "DB_PASSWORD=Zq8!vN3rT7xLp2Wd\n");
  stage(r.repo, ".env", "A=1\n");
  const res = commitGate(gateInput(r, stagedTreeHash(r.repo).hash));
  assert.ok(!res.ok);
  if (res.ok) return;
  assert.deepEqual(res.findings.map((f) => `${f.file}:${f.line}:${f.kind}`).sort(), [
    ".env.example:1:template-real-value", ".env:0:secret-file", "src/pay.ts:1:stripe-key",
  ]);
  const text = JSON.stringify(res);
  assert.ok(!text.includes(tok) && !text.includes("Zq8!vN3rT7xLp2Wd"));
  assert.equal(git(r.repo, ["rev-list", "--count", "HEAD"]).trim(), "1");
});

test("R55: a hook in .git/hooks/pre-commit and a core.hooksPath hook do not run through the gate", () => {
  const r = makeRepo();
  const marker = join(r.repo, "..", "hook-ran");
  const hook = `#!/bin/sh\necho ran >> "${marker}"\nexit 1\n`;
  writeFileSync(join(r.repo, ".git/hooks/pre-commit"), hook, { mode: 0o755 });
  writeFileSync(join(r.repo, ".git/hooks/commit-msg"), hook, { mode: 0o755 });
  const planted = join(r.repo, "..", "planted");
  mkdirSync(planted);
  writeFileSync(join(planted, "pre-commit"), hook, { mode: 0o755 });
  git(r.repo, ["config", "core.hooksPath", planted]);
  stage(r.repo, "src/a.ts", "a\n");
  // sanity: a plain commit WOULD run the hook and fail
  assert.throws(() => execFileSync("git", ["-C", r.repo, "commit", "-q", "-m", "x"], { stdio: "pipe" }));
  assert.ok(existsSync(marker));
  execFileSync("rm", [marker]);
  const res = commitGate(gateInput(r, stagedTreeHash(r.repo).hash));
  assert.ok(res.ok);
  assert.equal(existsSync(marker), false, "hook must not run");
  assert.equal(git(r.repo, ["log", "-1", "--format=%s"]).trim(), "task commit");
  // the empty hooks folder must really be empty
  writeFileSync(join(r.hooks, "x"), "");
  stage(r.repo, "src/b.ts", "b\n");
  assert.throws(() => commitWithHooksOff(r.repo, r.msg, r.hooks), /empty folder/);
});

test("branch from base needs a clean tree; trial merge reports conflicts and changes nothing", () => {
  const r = makeRepo();
  writeFileSync(join(r.repo, "dirty.txt"), "x");
  assert.throws(() => createBranch(r.repo, "task/t-1", "main", r.hooks), /not clean/);
  assert.equal(statusPorcelain(r.repo).length, 1);
  execFileSync("rm", [join(r.repo, "dirty.txt")]);
  createBranch(r.repo, "task/t-1", "main", r.hooks);
  assert.throws(() => createBranch(r.repo, "--bad", "main", r.hooks), /invalid branch/);
  stage(r.repo, "a.txt", "branch change\n");
  git(r.repo, ["-c", `core.hooksPath=${r.hooks}`, "commit", "-q", "--no-verify", "-m", "b"]);
  assert.equal(trialMerge(r.repo, "main", "task/t-1").clean, true);
  git(r.repo, ["-c", `core.hooksPath=${r.hooks}`, "switch", "-q", "main"]);
  stage(r.repo, "a.txt", "main change\n");
  git(r.repo, ["-c", `core.hooksPath=${r.hooks}`, "commit", "-q", "--no-verify", "-m", "m"]);
  const t = trialMerge(r.repo, "main", "task/t-1");
  assert.equal(t.clean, false);
  assert.deepEqual(t.conflicts, ["a.txt"]);
  assert.equal(statusPorcelain(r.repo).length, 0);
});

test("R53: PR description from default sections; tested locally unticked; excluded from git", () => {
  const r = makeRepo();
  createBranch(r.repo, "task/t-2", "main", r.hooks);
  stage(r.repo, "src/new.ts", "n\n");
  git(r.repo, ["-c", `core.hooksPath=${r.hooks}`, "commit", "-q", "--no-verify", "-m", "Add new module"]);
  const res = writePrDescription({
    repo: r.repo, title: "Add the new module", summary: "Adds it.", howToTest: "npm test", base: "main",
    typeOfChange: ["new feature"], checklist: { "tests added": true, "tested locally": true },
  });
  const md = readFileSync(res.path, "utf8");
  assert.match(md, /^# Add the new module/);
  for (const s of ["Ticket", "Summary", "Type of change", "How to test", "Notes for reviewer", "File changes", "Commits", "Checklist"]) assert.match(md, new RegExp(`## ${s}`));
  assert.match(md, /- \[x\] New feature/);
  assert.match(md, /- \[x\] Tests added or updated/);
  assert.match(md, /- \[ \] Tested locally/);
  assert.match(md, /1 file\(s\) changed/);
  assert.match(md, /`src\/new.ts` \(added\)/);
  assert.match(md, /Add new module/);
  assert.match(readFileSync(join(r.repo, ".git/info/exclude"), "utf8"), /\/docs\/PR_DESCRIPTION\.md/);
  assert.equal(statusPorcelain(r.repo).length, 0, "PR description is invisible to git status");
  writePrDescription({ repo: r.repo, title: "Add the new module", summary: "Again.", howToTest: "x", base: "main" });
  assert.equal(readFileSync(join(r.repo, ".git/info/exclude"), "utf8").match(/PR_DESCRIPTION/g)!.length, 1);
});

test("R53: PR description follows the project's template", () => {
  const r = makeRepo();
  mkdirSync(join(r.repo, ".github"));
  writeFileSync(join(r.repo, ".github/pull_request_template.md"),
    "## What changed\n\n<describe>\n\n## Type of change\n- [ ] Bug fix\n- [ ] Feature\n\n## Checklist\n- [ ] I tested locally\n- [ ] Docs updated\n\n## Screenshots\n\nnone\n");
  const res = writePrDescription({
    repo: r.repo, title: "Fix it", summary: "Fixed.", howToTest: "t", base: "main", typeOfChange: ["bug"], checklist: { docs: true, locally: true },
  });
  const md = readFileSync(res.path, "utf8");
  assert.equal(res.templateUsed, ".github/pull_request_template.md");
  assert.match(md, /Fixed\./);
  assert.match(md, /- \[x\] Bug fix/);
  assert.match(md, /- \[ \] Feature/);
  assert.match(md, /- \[ \] I tested locally/);
  assert.match(md, /- \[x\] Docs updated/);
  assert.match(md, /## Screenshots/);
  assert.match(md, /## File changes/);
});
