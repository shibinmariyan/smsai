import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { git } from "../git/git.ts";
import { serializeDocument } from "../docs/frontmatter.ts";
import { stagedTreeHash } from "./tree-hash.ts";
import { verifyCheckEvidence } from "./check.ts";
import { runSecretScanCheck } from "./secret-scan-run.ts";

function repoWith(files: Record<string, string>): string {
  const repo = tempDir("smsai-f1g-");
  git(repo, ["init", "-q", "-b", "main"]);
  mkdirSync(join(repo, ".smsai"));
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(repo, p, ".."), { recursive: true });
    writeFileSync(join(repo, p), t);
  }
  git(repo, ["add", ...Object.keys(files).map((f) => f.split("/")[0]!).filter((v, i, a) => a.indexOf(v) === i)]);
  return repo;
}

test("E3: the clearance tree hash leaves out the approved and reapproved front matter records, and nothing else", () => {
  const body = "# LLD\nbody\n";
  const repo = repoWith({ "docs/lld/LLD-000001.md": serializeDocument({ id: "LLD-000001", task: "T" }, body), "src/a.ts": "export const a = 1;\n" });
  const plain = stagedTreeHash(repo).hash;
  const meta = { id: "LLD-000001", task: "T", approved: { by: "u", at: "now", hash: "h" } };
  writeFileSync(join(repo, "docs/lld/LLD-000001.md"), serializeDocument(meta, body));
  git(repo, ["add", "docs"]);
  assert.equal(stagedTreeHash(repo).hash, plain, "approval record");
  writeFileSync(join(repo, "docs/lld/LLD-000001.md"), serializeDocument({ ...meta, reapproved: [{ parent: "P", superseder: "S", by: "u", at: "now", hash: "h" }] }, body));
  git(repo, ["add", "docs"]);
  assert.equal(stagedTreeHash(repo).hash, plain, "reapproval record");
  writeFileSync(join(repo, "docs/lld/LLD-000001.md"), serializeDocument({ ...meta, task: "other" }, body));
  git(repo, ["add", "docs"]);
  assert.notEqual(stagedTreeHash(repo).hash, plain, "other front matter keys still count");
  writeFileSync(join(repo, "docs/lld/LLD-000001.md"), serializeDocument(meta, body + "edit\n"));
  git(repo, ["add", "docs"]);
  assert.notEqual(stagedTreeHash(repo).hash, plain, "the body still counts");
});

test("R61: the secret-scan run is a check record of kind secret-scan with the staged tree hash; findings fail it and never show the value", () => {
  const repo = repoWith({ "src/a.ts": "export const a = 1;\n" });
  const runDir = join(repo, ".smsai", "runs", "r1");
  mkdirSync(runDir, { recursive: true });
  const ok = runSecretScanCheck({ projectDir: repo, runDir, id: "s1" });
  assert.equal(ok.record.checkKind, "secret-scan");
  assert.equal(ok.record.treeHash, stagedTreeHash(repo, ["docs/*/index.md", "docs/security/SEC-*.md", "docs/qa/QA-*.md"]).hash);
  assert.equal(verifyCheckEvidence(runDir, "s1").ok, true);
  const secret = "AKIA" + "ABCDEFGHIJKLMNOP";
  writeFileSync(join(repo, "src/b.ts"), `export const k = "${secret}";\n`);
  git(repo, ["add", "src"]);
  const bad = runSecretScanCheck({ projectDir: repo, runDir, id: "s2" });
  assert.equal(verifyCheckEvidence(runDir, "s2").ok, false);
  assert.match(readFileSync(bad.record.outputPath, "utf8"), /src\/b\.ts:1/);
  assert.doesNotMatch(readFileSync(bad.record.outputPath, "utf8"), new RegExp(secret));
  assert.throws(() => runSecretScanCheck({ projectDir: repo, runDir, id: "s2" }), /never overwritten/);
});
