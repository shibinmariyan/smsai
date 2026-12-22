import { test } from "node:test";
import assert from "node:assert/strict";
import { confirmedSourceFolders, proposeSourceFolders } from "./source-folders.ts";

const none = (): undefined => undefined;
const values = (files: string[], excluded: string[] = []): string[] => proposeSourceFolders(files, excluded, none).folders.map((f) => f.value);

test("JS/TS sample: src and tests are proposed with their source files as the source", () => {
  const r = proposeSourceFolders(["package.json", "src/a.ts", "src/b.test.ts", "tests/c.test.ts", "README.md"], [], none);
  assert.deepEqual(r.folders.map((f) => f.value), ["src/**", "tests/**"]);
  assert.equal(r.folders[0]!.source, "src/a.ts");
  assert.equal(r.rootSource, null);
});

test("Python sample: the package folder and tests are proposed", () => {
  assert.deepEqual(values(["pyproject.toml", "mypkg/__init__.py", "mypkg/core.py", "tests/test_core.py"]), ["mypkg/**", "tests/**"]);
});

test("protected, other-role and secret folders are never proposed; a folder holding one is split", () => {
  const files = [
    ".github/scripts/x.js", ".claude/hooks/a.js", ".smsai/x.js", ".husky/pre-commit.js", "infra/deploy.py", "migrations/001.py",
    "app/main.py", "app/migrations/002.py", "app/models/user.py", "app/util.py", "keys/server.key.py", "ops/tool.py",
  ];
  assert.deepEqual(values(files, ["ops"]), ["app/models/**", "keys/**"]);
});

test("root-level source: no pattern is invented, the fact says so", () => {
  const r = proposeSourceFolders(["main.py", "setup.py"], [], none);
  assert.deepEqual(r.folders, []);
  assert.match(r.rootSource!.value, /2 source file\(s\) at the project root/);
});

test("confirmed folders need a confirmation record naming the exact facts bytes", async () => {
  const { createHash } = await import("node:crypto");
  const facts = JSON.stringify({ sourceFolders: [{ value: "src/**" }, { value: "**" }] });
  const sha = createHash("sha256").update(facts).digest("hex");
  const files: Record<string, string> = { ".smsai/facts.json": facts };
  const read = (r: string): string | null => files[r] ?? null;
  assert.equal(confirmedSourceFolders(read).state, "pending");
  files[".smsai/facts-confirmed.json"] = JSON.stringify({ facts_sha256: "0".repeat(64) });
  assert.match((confirmedSourceFolders(read) as { reason: string }).reason, /changed since/);
  files[".smsai/facts-confirmed.json"] = JSON.stringify({ facts_sha256: sha });
  assert.deepEqual(confirmedSourceFolders(read), { state: "confirmed", folders: ["src/**"] });
});
