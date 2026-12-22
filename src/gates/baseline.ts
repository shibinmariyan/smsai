// The baseline run (plan section 3, QA clearance, "Baseline"; R47): at run start the runner runs the full suite once on the base
// commit and records what it found, so that a later failure of the same suite is labelled pre-existing and never hidden.
// The run is synchronous because the run-start call is; the command runs in its own process group with a cleared environment.
import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { clearedEnv, toArgv } from "./check.ts";
import { wrapCommand, type SandboxInfo, type SandboxSpec, type WrapDeps } from "./sandbox.ts";

/** The project's full-suite command, as the context supplies it (from the confirmed facts). */
export interface BaselineSuite {
  /** Argument array or a plain string with no shell syntax. */
  command: string[] | string;
  cwd?: string;
  timeoutMs?: number;
  home: string;
  /** The runner's own sandbox (m4/PLAN.md S1); absent: not sandboxed. */
  sandbox?: SandboxSpec;
  sandboxDeps?: WrapDeps;
}

export type BaselineStatus = "passed" | "failed" | "timed out" | "not runnable" | "no suite";

export interface BaselineRecord {
  schema: 1;
  status: BaselineStatus;
  argv: string[];
  exitCode: number | null;
  at: string;
  /** Run-folder-relative log of the output (last 64 KiB); absent when nothing ran. */
  log?: string;
  note?: string;
  sandbox?: SandboxInfo;
}

export const BASELINE_FILE = "baseline.json";
const MAX_LOG = 64 * 1024;

/** Run the suite once and write `<runDir>/baseline.json` (and `baseline.log`). A null suite records "no suite". */
export function runBaseline(runDir: string, suite: BaselineSuite | null, at: Date): BaselineRecord {
  const stamp = at.toISOString();
  let rec: BaselineRecord;
  if (!suite) rec = { schema: 1, status: "no suite", argv: [], exitCode: null, at: stamp, note: "the project facts name no test command" };
  else {
    let argv: string[] | null = null;
    let why = "";
    try {
      argv = toArgv(suite.command);
    } catch (e) {
      why = (e as Error).message;
    }
    if (!argv) rec = { schema: 1, status: "not runnable", argv: Array.isArray(suite.command) ? suite.command : [suite.command], exitCode: null, at: stamp, note: why };
    else {
      const wrapped = suite.sandbox ? wrapCommand(argv, suite.sandbox, suite.sandboxDeps) : { argv, info: { level: "not sandboxed", reason: "no sandbox was requested" } as SandboxInfo };
      const r = spawnSync(wrapped.argv[0]!, wrapped.argv.slice(1), { cwd: suite.cwd ?? process.cwd(), env: clearedEnv(suite.home), shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: suite.timeoutMs ?? 10 * 60_000, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, detached: true } as SpawnSyncOptions);
      if (r.pid) {
        try {
          process.kill(-r.pid, "SIGKILL"); // leftovers of the process group
        } catch {
          /* already gone */
        }
      }
      const timedOut = (r.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
      const failedToStart = r.error !== undefined && !timedOut && (r.error as NodeJS.ErrnoException).code !== "ENOBUFS";
      const out = Buffer.concat([Buffer.from(r.stdout ?? ""), Buffer.from(r.stderr ?? "")]);
      const tail = out.length > MAX_LOG ? out.subarray(out.length - MAX_LOG) : out;
      const status: BaselineStatus = failedToStart ? "not runnable" : timedOut ? "timed out" : r.status === 0 ? "passed" : "failed";
      rec = { schema: 1, status, argv, exitCode: r.status, at: stamp, ...(failedToStart ? { note: r.error!.message } : {}), sandbox: wrapped.info };
      if (!failedToStart) {
        mkdirSync(runDir, { recursive: true });
        writeFileSync(join(runDir, "baseline.log"), tail);
        rec.log = "baseline.log";
      }
    }
  }
  writeJsonAtomic(join(runDir, BASELINE_FILE), rec);
  return rec;
}

export function readBaseline(runDir: string): BaselineRecord | null {
  const f = join(runDir, BASELINE_FILE);
  if (!existsSync(f)) return null;
  try {
    const v = readJson(f) as BaselineRecord;
    return v && v.schema === 1 && typeof v.status === "string" && Array.isArray(v.argv) ? v : null;
  } catch {
    return null;
  }
}

/** True when this command already failed (exit non-zero, not timed out, started) on the base commit: its failure is pre-existing. */
export function isPreExisting(runDir: string, argv: readonly string[]): boolean {
  const b = readBaseline(runDir);
  return b !== null && b.status === "failed" && b.argv.length === argv.length && b.argv.every((a, i) => a === argv[i]);
}

export const PRE_EXISTING_NOTE = "pre-existing: this command already failed on the base commit (run-start baseline)";
