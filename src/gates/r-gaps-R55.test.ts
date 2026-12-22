// R55: "Code planted in a git hook never runs outside the sandbox."
// Plan test: "An agent writes `.husky/pre-commit` and, through the shell, sets `core.hooksPath` and adds `.git/hooks/pre-commit`: the
// file write is refused (P4); the config change stops the commit; the runner's commit runs no hook; the project's real pre-commit hook
// still runs, sandboxed, as a check." (The runner's commit running no hook is in gates.test.ts.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { fixture } from "../commands/fixture.ts";
import { checkCommandAllow, checkPathAllow } from "../policy/check.ts";
import { runCheck } from "./check.ts";

test("R55: writes to .husky/ and .git/hooks/ are refused by the core (P4), in any layer", async () => {
  const fx = fixture();
  assert.equal((await fx.cli("setup")).code, 0);
  for (const p of [".husky/pre-commit", ".husky/_/husky.sh", ".git/hooks/pre-commit", ".git/config"]) {
    const r = await fx.cli("policy", "explain", "write", p);
    assert.match(r.out, /^deny: decided by core \(core-protection-P4\)/, `${p}: ${r.out}`);
  }
  for (const p of [".husky/*", ".husky/**", ".git/**"]) assert.ok(checkPathAllow(p).some((i) => i.rule === "core-protection-P4"), p);
});

test("R55: shell commands that set core.hooksPath or write a hook are refused by the core", async () => {
  const fx = fixture();
  assert.equal((await fx.cli("setup")).code, 0);
  for (const c of ["git config core.hooksPath /tmp/evil", "git config --global core.hooksPath x", "git -c core.hooksPath=/tmp/x commit -m y"]) {
    const r = await fx.cli("policy", "explain", "command", c);
    assert.match(r.out, /^deny: decided by core/, `${c}: ${r.out}`);
  }
  assert.ok(checkCommandAllow("git config core.hooksPath x").some((i) => i.rule === "core-protection-P4"));
});

test("R55: the project's real pre-commit hook runs as a check, with a cleared environment and no shell", async () => {
  const dir = tempDir("smsai-r55-");
  mkdirSync(join(dir, ".husky"), { recursive: true });
  const hook = join(dir, ".husky", "pre-commit");
  writeFileSync(hook, `#!/bin/sh\necho "hook ran" > "$PWD/hook-ran.txt"\nif [ -n "$SMSAI_R55_SECRET" ]; then echo leaked >> "$PWD/hook-ran.txt"; fi\nexit 0\n`);
  chmodSync(hook, 0o755);
  process.env["SMSAI_R55_SECRET"] = "s3cret-value";
  try {
    const r = await runCheck({ projectDir: dir, runDir: dir, id: "hook", home: dir, command: [".husky/pre-commit"] });
    assert.equal(r.record.exitCode, 0, r.tail);
  } finally {
    delete process.env["SMSAI_R55_SECRET"];
  }
  assert.ok(existsSync(join(dir, "hook-ran.txt")), "the hook did not run");
  assert.doesNotMatch(readFileSyncSafe(join(dir, "hook-ran.txt")), /leaked/, "the hook saw the runner's environment");
});

import { readFileSync } from "node:fs";
const readFileSyncSafe = (p: string): string => readFileSync(p, "utf8");
