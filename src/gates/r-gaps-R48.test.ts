// R48: "The runner leaves no processes behind, and SMSAI's disk use stays bounded."
// Plan test: "Time out and cancel checks that start child processes: none remains. After 50 fake-model runs no run folder is left and
// the log-size warning appears past its limit." (The 50-run soak is not run here.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "../test-support/tmp.ts";
import { fixture } from "../commands/fixture.ts";
import { processIsAlive } from "../core/lock.ts";
import { runCheck } from "./check.ts";

const waitDead = async (pid: number, ms = 5000): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (!processIsAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !processIsAlive(pid);
};
/** The pid once the file holds one: `writeFileSync` creates the file before it writes, so under load an existing file
 * can still be empty (read as pid 0, which names this process's own group and is always "alive"). */
const pidOf = async (file: string): Promise<number> => {
  const read = (): number => (existsSync(file) ? Number(readFileSync(file, "utf8").trim()) : 0);
  for (let i = 0; i < 100 && !(read() > 0); i++) await new Promise((r) => setTimeout(r, 50));
  const pid = read();
  assert.ok(Number.isInteger(pid) && pid > 0, `no pid in ${file}`);
  return pid;
};
/** A command that starts a grandchild, records its pid, then does `then`. */
const withChild = (pidFile: string, then: string): string[] => [process.execPath, "-e", `
const { spawn } = require("node:child_process");
const c = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
require("node:fs").writeFileSync(${JSON.stringify(pidFile + ".parent")}, String(process.pid));
require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
${then}`];

test("R48: a check that times out leaves no child process behind", async () => {
  const dir = tempDir();
  const pidFile = join(dir, "child.pid");
  const r = await runCheck({ projectDir: dir, runDir: dir, id: "t1", home: dir, timeoutMs: 700, command: withChild(pidFile, "setInterval(()=>{},1000);") });
  assert.equal(r.record.timedOut, true);
  const pid = await pidOf(pidFile);
  assert.ok(await waitDead(pid), `child ${pid} is still running`);
});

test("R48: a check that exits while its child keeps running leaves no child process behind", async () => {
  const dir = tempDir();
  const pidFile = join(dir, "child.pid");
  const r = await runCheck({ projectDir: dir, runDir: dir, id: "t2", home: dir, command: withChild(pidFile, "setTimeout(()=>process.exit(0), 300);") });
  assert.equal(r.record.exitCode, 0);
  assert.ok(await waitDead(await pidOf(pidFile)), "the orphaned child is still running");
});

test("R48: a cancelled runner (SIGTERM to the smsai process during a check) leaves no child process behind", async () => {
  const dir = tempDir();
  const pidFile = join(dir, "grandchild.pid");
  const { spawn } = await import("node:child_process");
  const script = join(dir, "runner.mjs");
  writeFileSync(script, `import { runCheck } from ${JSON.stringify(new URL("./check.ts", import.meta.url).href)};
await runCheck({ projectDir: ${JSON.stringify(dir)}, runDir: ${JSON.stringify(dir)}, id: "c1", home: ${JSON.stringify(dir)}, command: ${JSON.stringify(withChild(pidFile, "setInterval(()=>{},1000);"))} });`);
  const p = spawn(process.execPath, [script], { stdio: "ignore" });
  const pid = await pidOf(pidFile);
  p.kill("SIGTERM");
  await new Promise((r) => p.on("close", r));
  const gone = await waitDead(pid, 1500);
  if (!gone) {
    for (const f of [pidFile, `${pidFile}.parent`]) {
      try { process.kill(Number(readFileSync(f, "utf8")), "SIGKILL"); } catch { /* gone */ }
    }
  }
  assert.ok(gone, `the check's child ${pid} survived the runner being cancelled`);
});

test("R48: a log far past any sensible limit makes `smsai doctor` or `smsai status` warn about log size", async () => {
  const fx = fixture();
  assert.equal((await fx.cli("setup")).code, 0);
  mkdirSync(join(fx.dir, ".smsai/logs"), { recursive: true });
  const big = join(fx.dir, ".smsai/logs/audit-2020-01.jsonl");
  writeFileSync(big, "");
  truncateSync(big, 300 * 1024 * 1024);
  const out = (await fx.cli("doctor")).out + (await fx.cli("status")).out;
  assert.match(out, /log.*(size|large|big|MB)/i);
});
