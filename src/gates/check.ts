// `smsai check`: run ONE confirmed project command with a cleared environment, a timeout and
// bounded output. The record's id is the "observed evidence" id (plan section 3 rule 6; R41, R47).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJson, writeJsonAtomic, writeFileAtomic } from "../core/json-file.ts";
import { stampFor } from "./stamp.ts";
import { isPreExisting, PRE_EXISTING_NOTE } from "./baseline.ts";
import { wrapCommand, type SandboxInfo, type SandboxSpec, type WrapDeps } from "./sandbox.ts";

export interface CheckRecord {
  id: string;
  argv: string[];
  exitCode: number;
  startedAt: string;
  finishedAt: string;
  outputPath: string;
  truncated: boolean;
  /** Extra facts so "timed out" and "could not start" are never reported as a plain fail. */
  timedOut: boolean;
  signal: string | null;
  spawnError: string | null;
  totalBytes: number;
  omittedBytes: number;
  /** Where the run came from (R61): the stage attempt that ran it. Absent when no attempt was open (the Lead's own run). */
  origin?: CheckOrigin;
  /** "command": a confirmed project command; "secret-scan": the runner's built-in secret scan (plan section 8 item 16). Absent: "command". */
  checkKind?: "command" | "secret-scan";
  /** The staged tree the check ran on (tree hash, plan section 3), when something was staged and nothing tracked was unstaged. */
  treeHash?: string;
  /** Whether the runner's own sandbox wrapped the command (m4/PLAN.md S1), and if not, why. Absent in records written before the runner had its own sandbox. */
  sandbox?: SandboxInfo;
}

/** The attempt and stage that ran a check (plan section 8 item 20: reviewers' evidence must be their own). */
export interface CheckOrigin {
  attempt: string;
  stage: string;
  /** "review" for a verdict stage, "stage" for the others, as the tracker row says. */
  stageKind: string;
  agent: string;
}

export interface RunCheckOptions {
  /** The project folder the command runs in. */
  projectDir: string;
  /** The run folder; output goes to <runDir>/checks/<id>.log and the record to <id>.json. */
  runDir: string;
  id: string;
  /** Argument array, or a plain string with no shell syntax (split on spaces). */
  command: string[] | string;
  /** HOME for the command; the caller passes a folder, the real HOME is never inherited. */
  home: string;
  timeoutMs?: number;
  /** Total bytes kept in the log (head + tail). Default 64 KiB. */
  maxOutputBytes?: number;
  /** Explicit extra variables (e.g. CI=1). Never copied from the runner's environment. */
  env?: Record<string, string>;
  /** Number of final lines returned for the agent's context. Default 40. */
  tailLines?: number;
  /** Stamp the record with this origin and tree hash; default: found from the run folder (the open attempt) by `stampFor`. */
  stamp?: { origin?: CheckOrigin; treeHash?: string };
  checkKind?: "command" | "secret-scan";
  /** Run the command in the runner's own sandbox (m4/PLAN.md S1). Absent: not sandboxed, recorded as such. */
  sandbox?: SandboxSpec;
  /** For tests: the platform, home, PATH and probe the sandbox is built for. */
  sandboxDeps?: WrapDeps;
}

export interface CheckResult {
  record: CheckRecord;
  recordPath: string;
  /** At most `tailLines` last lines, each capped; what may enter an agent's context. */
  tail: string;
}

export class CheckError extends Error {}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const SHELL_SYNTAX = /[|&;<>()$`\\"'*?[\]{}~!#\n\r]/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function checkPaths(runDir: string, id: string): { record: string; log: string } {
  if (!ID_RE.test(id)) throw new CheckError(`invalid check id: ${JSON.stringify(id)}`);
  const dir = join(runDir, "checks");
  return { record: join(dir, `${id}.json`), log: join(dir, `${id}.log`) };
}

/** Turn the command into an argv, refusing anything that needs a shell. */
export function toArgv(command: string[] | string): string[] {
  if (typeof command === "string") {
    if (SHELL_SYNTAX.test(command)) throw new CheckError("command needs a shell (pipes, quotes, redirects, substitution); pass an argument array instead");
    command = command.trim().split(/\s+/).filter(Boolean);
  }
  if (!Array.isArray(command) || command.length === 0 || command.some((a) => typeof a !== "string" || a.includes("\0"))) {
    throw new CheckError("command must be a non-empty array of strings");
  }
  if (command[0]!.length === 0) throw new CheckError("command program is empty");
  return command;
}

/** The only environment a check sees: PATH, HOME, LANG and an explicit allowlist. */
export function clearedEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    LANG: process.env["LANG"] ?? "C.UTF-8",
  };
  for (const [k, v] of Object.entries(extra)) {
    if (!ENV_NAME.test(k)) throw new CheckError(`invalid environment variable name: ${JSON.stringify(k)}`);
    env[k] = v;
  }
  return env;
}

/** Keeps the first half and the last half of what a process prints, in bounded memory. */
class BoundedOutput {
  private head: Buffer[] = [];
  private headBytes = 0;
  private tail: Buffer = Buffer.alloc(0);
  total = 0;
  private readonly headMax: number;
  private readonly tailMax: number;
  constructor(max: number) {
    this.headMax = Math.ceil(max / 2);
    this.tailMax = Math.floor(max / 2);
  }
  push(chunk: Buffer): void {
    this.total += chunk.length;
    if (this.headBytes < this.headMax) {
      const take = Math.min(this.headMax - this.headBytes, chunk.length);
      this.head.push(chunk.subarray(0, take));
      this.headBytes += take;
      chunk = chunk.subarray(take);
    }
    if (chunk.length === 0 || this.tailMax === 0) return;
    this.tail = Buffer.concat([this.tail, chunk]);
    if (this.tail.length > this.tailMax * 2) this.tail = this.tail.subarray(this.tail.length - this.tailMax);
  }
  finish(): { text: string; omitted: number } {
    const head = Buffer.concat(this.head);
    const tail = this.tail.length > this.tailMax ? this.tail.subarray(this.tail.length - this.tailMax) : this.tail;
    const omitted = this.total - head.length - tail.length;
    if (omitted <= 0) return { text: Buffer.concat([head, tail]).toString("utf8"), omitted: 0 };
    const marker = `\n[... ${omitted} bytes omitted by smsai check ...]\n`;
    return { text: head.toString("utf8") + marker + tail.toString("utf8"), omitted };
  }
}

function tailOf(text: string, lines: number): string {
  const all = text.split("\n");
  if (all.at(-1) === "") all.pop();
  return all.slice(-lines).map((l) => (l.length > 500 ? `${l.slice(0, 500)}...` : l)).join("\n");
}

/** The origin, kind and tree hash a new record carries: given by the caller, else read from the run folder. */
export function stampFields(opts: { projectDir: string; runDir: string; stamp?: RunCheckOptions["stamp"]; checkKind?: RunCheckOptions["checkKind"] }): Pick<CheckRecord, "origin" | "checkKind" | "treeHash"> {
  const s = opts.stamp ?? stampFor(opts.projectDir, opts.runDir);
  return { ...(s.origin ? { origin: s.origin } : {}), ...(s.treeHash ? { treeHash: s.treeHash } : {}), ...(opts.checkKind ? { checkKind: opts.checkKind } : {}) };
}

export async function runCheck(opts: RunCheckOptions): Promise<CheckResult> {
  const argv = toArgv(opts.command);
  const paths = checkPaths(opts.runDir, opts.id);
  if (existsSync(paths.record)) throw new CheckError(`check id ${opts.id} already has a record; evidence is never overwritten`);
  const env = clearedEnv(opts.home, opts.env);
  const stamp = stampFields(opts); // taken before the command runs: the tree it ran on
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
  const out = new BoundedOutput(opts.maxOutputBytes ?? 64 * 1024);
  mkdirSync(join(opts.runDir, "checks"), { recursive: true });
  const wrapped = opts.sandbox ? wrapCommand(argv, opts.sandbox, opts.sandboxDeps) : { argv, info: { level: "not sandboxed", reason: "no sandbox was requested" } as SandboxInfo };

  const startedAt = new Date().toISOString();
  const outcome = await new Promise<{ code: number; signal: string | null; timedOut: boolean; spawnError: string | null }>((resolve) => {
    let timedOut = false;
    let settled = false;
    const child = spawn(wrapped.argv[0]!, wrapped.argv.slice(1), {
      cwd: opts.projectDir,
      env,
      shell: false,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const done = (r: { code: number; signal: string | null; spawnError: string | null }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      detach();
      resolve({ ...r, timedOut });
    };
    const killGroup = (sig: NodeJS.Signals): void => {
      try {
        if (child.pid) process.kill(-child.pid, sig);
      } catch {
        /* already gone */
      }
    };
    // Cancelling the runner (SIGTERM, SIGINT, SIGHUP) or exiting early must not leave the check or its children (R48):
    // stop the whole process group, then let the signal take its usual effect.
    const onSignal = (sig: NodeJS.Signals): void => {
      killGroup("SIGKILL");
      detach();
      process.kill(process.pid, sig);
    };
    const onExit = (): void => killGroup("SIGKILL");
    const SIGNALS: NodeJS.Signals[] = ["SIGTERM", "SIGINT", "SIGHUP"];
    const handlers = SIGNALS.map((sig) => [sig, () => onSignal(sig)] as const);
    for (const [sig, h] of handlers) process.on(sig, h);
    process.on("exit", onExit);
    function detach(): void {
      for (const [sig, h] of handlers) process.off(sig, h);
      process.off("exit", onExit);
    }
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup("SIGTERM");
      setTimeout(() => killGroup("SIGKILL"), 2000).unref();
    }, timeoutMs);
    child.stdout.on("data", (c: Buffer) => out.push(c));
    child.stderr.on("data", (c: Buffer) => out.push(c));
    child.on("error", (e) => done({ code: -1, signal: null, spawnError: e.message }));
    child.on("close", (code, signal) => {
      killGroup("SIGKILL"); // leftovers of the process group
      done({ code: code ?? -1, signal, spawnError: null });
    });
  });
  const finishedAt = new Date().toISOString();

  const { text, omitted } = out.finish();
  writeFileAtomic(paths.log, text);
  const record: CheckRecord = {
    id: opts.id,
    argv,
    exitCode: outcome.code,
    startedAt,
    finishedAt,
    outputPath: paths.log,
    truncated: omitted > 0,
    timedOut: outcome.timedOut,
    signal: outcome.signal,
    spawnError: outcome.spawnError,
    totalBytes: out.total,
    omittedBytes: omitted,
    ...stamp,
    sandbox: wrapped.info,
  };
  writeJsonAtomic(paths.record, record);
  return { record, recordPath: paths.record, tail: tailOf(text, opts.tailLines ?? 40) };
}

export interface EvidenceVerdict {
  ok: boolean;
  reason?: string;
  /** The command failed and the run-start baseline shows the same command already failing on the base commit (R47). */
  preExisting?: boolean;
  record?: CheckRecord;
}

/** Observed evidence (R47): the record exists, its log exists, and the command passed (exit 0, not timed out). */
export function verifyCheckEvidence(runDir: string, id: string): EvidenceVerdict {
  let paths: { record: string; log: string };
  try {
    paths = checkPaths(runDir, id);
  } catch (e) {
    return { ok: false, reason: (e as Error).message };
  }
  if (!existsSync(paths.record)) return { ok: false, reason: `no check record for ${id}` };
  let record: CheckRecord;
  try {
    record = readJson(paths.record) as CheckRecord;
  } catch (e) {
    return { ok: false, reason: `unreadable record: ${(e as Error).message}` };
  }
  if (record.id !== id || !Array.isArray(record.argv) || typeof record.exitCode !== "number") {
    return { ok: false, reason: "record is malformed", record };
  }
  if (!existsSync(paths.log)) return { ok: false, reason: "output log is missing", record };
  if (record.spawnError) return { ok: false, reason: "command could not start (not runnable)", record };
  if (record.timedOut) return { ok: false, reason: "command timed out", record };
  if (record.exitCode !== 0) {
    const pre = isPreExisting(runDir, record.argv);
    return { ok: false, reason: `command failed with exit code ${record.exitCode}${pre ? ` (${PRE_EXISTING_NOTE})` : ""}`, ...(pre ? { preExisting: true } : {}), record };
  }
  return { ok: true, record };
}

export function readCheckLog(runDir: string, id: string): string {
  return readFileSync(checkPaths(runDir, id).log, "utf8");
}
