// R8: "An interrupted run can be resumed or abandoned with one documented command, and state files are never torn."
// Plan test: "Kill the process mid-stage and the runner mid-write: every JSON state file is complete (old or new version), a stale
// lock is taken over with a log entry, and resume or abort works. `smsai abort --discard` restores only ledger files."
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serializeDocument } from "../docs/frontmatter.ts";
import { tempDir } from "../test-support/tmp.ts";
import { approveDoc, lldDone, must, started } from "./g2-support.ts";

const JSON_FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "core", "json-file.ts");

test("R8: a writer killed (SIGKILL) while rewriting a state file leaves the old or the new version, complete, never a torn file", async () => {
  const dir = tempDir("smsai-torn-");
  const file = join(dir, "state.json");
  const script = `import { writeJsonAtomic } from ${JSON.stringify(JSON_FILE)};
for (let i = 0; ; i++) writeJsonAtomic(${JSON.stringify(file)}, { n: i, pad: "x".repeat(2_000_000) });`;
  writeFileSync(join(dir, "w.mjs"), script);
  for (let round = 0; round < 6; round++) {
    const p = spawn(process.execPath, [join(dir, "w.mjs")], { stdio: "ignore" });
    await new Promise((r) => setTimeout(r, 150 + round * 40));
    p.kill("SIGKILL");
    await new Promise((r) => p.on("close", r));
    if (existsSync(file)) {
      const v = JSON.parse(readFileSync(file, "utf8")) as { n: number; pad: string };
      assert.equal(v.pad.length, 2_000_000, "torn file");
    }
  }
});

test("R8: after a kill mid-stage, a stale lock is taken over with a log entry and the run resumes", async () => {
  const { fx } = await started("small");
  must(await fx.cli("stage", "start", "lld"));
  writeFileSync(join(fx.dir, ".smsai/lock"), JSON.stringify({ pid: 2 ** 22 + 4242, started: "2026-12-15T09:00:00Z", command: "smsai stage start" }));
  const r = must(await fx.cli("run", "resume"));
  assert.match(r, /lld|attempt/i);
  const logs = join(fx.dir, ".smsai/logs");
  assert.match(readdirSync(logs).map((f) => readFileSync(join(logs, f), "utf8")).join(""), /lock\.takeover/);
  assert.equal(existsSync(join(fx.dir, ".smsai/lock")), false, "the lock is released after the command");
});

test("R8: abort abandons the run with one command and leaves the agents' changes in the tree", async () => {
  const { fx } = await started("small");
  fx.write("scratch.txt", "agent work\n");
  must(await fx.cli("abort", "T-0001"));
  assert.ok(existsSync(join(fx.dir, "scratch.txt")));
  assert.equal(existsSync(join(fx.dir, ".smsai/runs/run-T-0001")), false);
});

test("R8: `smsai abort --discard` restores only the files the ledger lists, from the base commit", { todo: "R8: `smsai abort --discard` is not implemented (abort ignores or rejects the flag; the listed file is not restored)" }, async () => {
  const { fx } = await started("small");
  await lldDone(fx);
  await approveDoc(fx, "LLD-000001");
  const { stageAndHandoff } = await import("./g2-support.ts");
  fx.write("src/index.js", "export const hello = () => 'changed';\n");
  fx.write("docs/impl/IMPL-000001.md", serializeDocument({ id: "IMPL-000001" }, "# impl\n"));
  must((await stageAndHandoff(fx, "implementation", { changed_paths: ["src/index.js", "docs/impl/IMPL-000001.md"], produced: [{ kind: "impl-status", path: "docs/impl/IMPL-000001.md" }] })) as never);
  fx.write("unlisted.txt", "not in the ledger\n");
  const r = await fx.cli("abort", "T-0001", "--discard");
  assert.equal(r.code, 0, r.out + r.err);
  assert.equal(readFileSync(join(fx.dir, "src/index.js"), "utf8"), "export const hello = () => 'hello';\n", "the listed file is restored");
  assert.ok(existsSync(join(fx.dir, "unlisted.txt")), "an unlisted file is left alone");
});
