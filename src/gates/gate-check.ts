// A policy check command run at its stage gate (plan section 8 item 12, "Checked"; item 10 for how it is held). The runner runs
// it, so it is held to the core protections itself: the command is checked again before each run, the environment is cleared,
// there is a time limit, and the output is kept in the run folder (`checks/gate-<name>-<n>.log`), never in the audit log. Run
// synchronously because handoff acceptance is one locked step.
import { spawnSync, type SpawnSyncOptionsWithBufferEncoding } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkCommandAllow } from "../policy/check.ts";
import { scriptProtectionIssues } from "./check-scripts.ts";
import { writeFileAtomic, writeJsonAtomic } from "../core/json-file.ts";
import { clearedEnv, toArgv, type CheckRecord } from "./check.ts";

export interface GateCheckResult { passed: boolean; id: string; exitCode: number; timedOut: boolean; spawnError: string | null; log: string; refused?: string }

export function runGateCheck(opts: { projectDir: string; runDir: string; name: string; command: string; home: string; timeoutMs?: number; maxBytes?: number }): GateCheckResult {
  const dir = join(opts.runDir, "checks");
  mkdirSync(dir, { recursive: true });
  const n = readdirSync(dir).filter((f) => f.startsWith(`gate-${opts.name}-`) && f.endsWith(".json")).length + 1;
  const id = `gate-${opts.name}-${n}`;
  const log = join(dir, `${id}.log`);
  // The core protections again, before each run: a command that was allowed when it was approved is held to what is true now.
  const refused = checkCommandAllow(opts.command)[0];
  if (refused) return { passed: false, id, exitCode: -1, timedOut: false, spawnError: null, log, refused: refused.message };
  // And the scripts it runs (package.json scripts, shell files), each command in them, against the core protections.
  const inScript = scriptProtectionIssues(opts.projectDir, opts.command)[0];
  if (inScript) return { passed: false, id, exitCode: -1, timedOut: false, spawnError: null, log, refused: `${inScript.path} runs "${inScript.segment}": ${inScript.message}` };
  const argv = toArgv(opts.command);
  mkdirSync(opts.home, { recursive: true });
  const startedAt = new Date().toISOString();
  // Its own process group (detached), so a timeout or the end of the command can stop everything it started (plan
  // item 16: "on timeout or cancel the whole process tree is stopped"), the same way the baseline suite is run.
  const r = spawnSync(argv[0]!, argv.slice(1), { cwd: opts.projectDir, env: clearedEnv(opts.home), shell: false, encoding: "buffer", timeout: opts.timeoutMs ?? 10 * 60_000, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"], detached: true } as SpawnSyncOptionsWithBufferEncoding);
  if (r.pid) {
    try {
      process.kill(-r.pid, "SIGKILL"); // leftovers of the process group
    } catch {
      /* already gone */
    }
  }
  const max = opts.maxBytes ?? 64 * 1024;
  const all = Buffer.concat([r.stdout ?? Buffer.alloc(0), r.stderr ?? Buffer.alloc(0)]);
  const kept = all.length > max ? Buffer.concat([all.subarray(0, max / 2), Buffer.from("\n[... output omitted by smsai ...]\n"), all.subarray(all.length - max / 2)]) : all;
  writeFileAtomic(log, kept.toString("utf8"));
  const timedOut = r.error !== undefined && (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
  const spawnError = r.error && !timedOut ? r.error.message : null;
  const exitCode = r.status ?? -1;
  const record: CheckRecord = { id, argv, exitCode, startedAt, finishedAt: new Date().toISOString(), outputPath: log, truncated: all.length > max, timedOut, signal: r.signal, spawnError, totalBytes: all.length, omittedBytes: Math.max(0, all.length - max) };
  writeJsonAtomic(join(dir, `${id}.json`), record);
  return { passed: exitCode === 0 && !timedOut && !spawnError, id, exitCode, timedOut, spawnError, log };
}
