// Detective checks (plan section 8, items 18 and 19; R43, R58): after every runner call the runner keeps
// the hash of each record of the run, and the audit log's entry count and chain head, in
// `<externalRoot>/<project-id>/integrity.json`, outside the project. At the next call a difference stops
// the run until the user looks. This closes the M0 gap "deleting the last log line is not detected":
// the log then has fewer entries than the copy, or another hash at the copied position.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { appendEvent, verifyLog } from "../core/audit-log.ts";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { msg, type RunnerMessage } from "./messages.ts";
import { runDirOf, smsaiDirOf, type RunnerContext, type Runtime } from "./context.ts";
import type { Problem } from "./types.ts";

export interface Anchor {
  schema: 1;
  /** The run whose records are covered; null when no run is active. */
  run: string | null;
  /** Run-folder-relative path -> SHA-256 of each record. */
  files: Record<string, string>;
  log: { entries: number; head: string };
  /** True from the start of a runner call until it finishes; a kill leaves it set. */
  pending: boolean;
  sealed_at: string;
  /** SHA-256 of the project policy file and of the generated host settings at the last seal (R44). Absent in a copy older than this check. */
  host?: HostFingerprint;
}

export interface HostFingerprint { policy: string; settings: string }

const sha = (buf: Buffer | string): string => createHash("sha256").update(buf).digest("hex");

/** Records of a run: state, attempts, the file ledger (if any) and every handoff and approval file. */
export function recordFiles(runDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (rel: string): void => {
    const p = join(runDir, rel);
    if (existsSync(p) && statSync(p).isFile()) out[rel] = sha(readFileSync(p));
  };
  for (const f of ["state.json", "attempts.json", "ledger.json", "baseline.json", "check-scripts.json"]) add(f);
  for (const dir of ["handoffs", "approvals"]) {
    const d = join(runDir, dir);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).sort()) add(`${dir}/${f}`);
  }
  return out;
}

/** The files whose change during a run stops it (R44): `.smsai/policy.json` and the generated host settings. */
export function hostFingerprint(ctx: RunnerContext): HostFingerprint {
  const of = (files: string[]): string => {
    const h = createHash("sha256");
    for (const f of files) h.update(f).update(existsSync(join(ctx.projectDir, f)) ? readFileSync(join(ctx.projectDir, f)) : "(none)").update("\0");
    return h.digest("hex");
  };
  return { policy: of([".smsai/policy.json"]), settings: of([".claude/settings.json", ".claude/settings.local.json"]) };
}

export function anchorPath(ctx: RunnerContext): string {
  return join(ctx.externalRoot, ctx.projectId, "integrity.json");
}

export function readAnchor(ctx: RunnerContext): Anchor | null {
  const p = anchorPath(ctx);
  if (!existsSync(p)) return null;
  const a = readJson(p) as Anchor;
  if (!a || a.schema !== 1) throw new Error(`${p}: not a schema 1 integrity copy`);
  return a;
}

function writeAnchor(ctx: RunnerContext, a: Anchor): void {
  mkdirSync(join(ctx.externalRoot, ctx.projectId), { recursive: true, mode: 0o700 });
  writeJsonAtomic(anchorPath(ctx), a);
}

export interface IntegrityReport {
  ok: boolean;
  /** The last call was cut off; records differ from the copy but the log is consistent with it. */
  interrupted: boolean;
  /** Names of records that differ because of an interrupted call (not a stop). */
  forgiven: number;
  problems: Problem[];
  message?: RunnerMessage;
}

const cap = (list: string[], n = 8): string => (list.length > n ? `${list.slice(0, n).join(", ")} and ${list.length - n} more` : list.join(", "));

/** Compare the project's records and log with the copy outside it. Reads only. */
export function checkIntegrity(ctx: RunnerContext, activeRun: string | null): IntegrityReport {
  const anchor = readAnchor(ctx);
  const smsaiDir = smsaiDirOf(ctx);
  const logProblems: Problem[] = [];
  const recordProblems: Problem[] = [];

  const log = verifyLog(smsaiDir, anchor?.log.entries);
  for (const p of log.problems) logProblems.push({ code: "log-chain", at: `${p.file}:${p.line}`, message: p.problem });
  if (anchor) {
    if (log.entries < anchor.log.entries) {
      logProblems.push({ code: "log-truncated", at: "logs", message: `the log has ${log.entries} entries; the copy outside the project has ${anchor.log.entries} (entries were removed)` });
    } else if (anchor.log.entries > 0 && log.anchorHash !== anchor.log.head) {
      logProblems.push({ code: "log-rewritten", at: "logs", message: `entry ${anchor.log.entries} is not the one the copy outside the project recorded` });
    }
  }

  if (!anchor) {
    if (activeRun) recordProblems.push({ code: "copy-missing", at: anchorPath(ctx), message: `run ${activeRun} has no copy outside the project to compare with` });
  } else {
    if (anchor.run !== activeRun) {
      recordProblems.push({ code: "run-mismatch", at: "tasks.json", message: `the copy covers run ${anchor.run ?? "(none)"}; the task list says ${activeRun ?? "(none)"}` });
    }
    if (anchor.run) {
      const now = recordFiles(runDirOf(ctx, anchor.run));
      for (const [f, h] of Object.entries(anchor.files)) {
        if (!(f in now)) recordProblems.push({ code: "record-removed", at: f, message: "removed since the last runner call" });
        else if (now[f] !== h) recordProblems.push({ code: "record-changed", at: f, message: "changed outside the runner since the last runner call" });
      }
      for (const f of Object.keys(now)) if (!(f in anchor.files)) recordProblems.push({ code: "record-added", at: f, message: "added outside the runner since the last runner call" });
    }
  }

  const hostProblems: Problem[] = [];
  if (anchor?.run && anchor.run === activeRun && anchor.host) {
    const now = hostFingerprint(ctx);
    if (now.policy !== anchor.host.policy) hostProblems.push({ code: "policy-changed", at: ".smsai/policy.json", message: "the project policy changed since the last runner call" });
    if (now.settings !== anchor.host.settings) hostProblems.push({ code: "settings-changed", at: ".claude/settings.json", message: "the generated host settings changed since the last runner call" });
  }

  const interrupted = anchor?.pending === true && logProblems.length === 0 && recordProblems.length > 0;
  const problems = [...logProblems, ...(interrupted ? [] : recordProblems), ...hostProblems];
  if (problems.length === 0) return { ok: true, interrupted, forgiven: interrupted ? recordProblems.length : 0, problems: [] };

  let message: RunnerMessage;
  if (logProblems.length > 0) message = msg("integrity.stopped.log", { detail: cap(logProblems.map((p) => p.message)) });
  else if (recordProblems.some((p) => p.code === "copy-missing")) message = msg("integrity.stopped.copy-missing", { run: activeRun ?? "" });
  else if (recordProblems.length === 0 || interrupted) message = msg("integrity.stopped.host", { what: hostProblems.some((p) => p.code === "policy-changed") ? "project policy" : "host settings", files: cap(hostProblems.map((p) => p.at ?? "")) });
  else message = msg("integrity.stopped.records", { files: cap(recordProblems.map((p) => p.at ?? "")) });
  return { ok: false, interrupted: false, forgiven: 0, problems, message };
}

/** Called after the check passed and before the work: a kill from here on is an interrupted call. */
export function markPending(rt: Runtime, run: string | null): void {
  const old = readAnchor(rt.ctx);
  const log = verifyLog(rt.smsaiDir);
  writeAnchor(rt.ctx, old ? { ...old, pending: true } : { schema: 1, run, files: run ? recordFiles(runDirOf(rt.ctx, run)) : {}, log: { entries: log.entries, head: log.head }, pending: true, sealed_at: rt.now.toISOString(), host: hostFingerprint(rt.ctx) });
}

/** Write the copy of the records and of the log's head and count. Call after any runner write. */
export function seal(rt: Runtime, run: string | null): void {
  const log = verifyLog(rt.smsaiDir);
  writeAnchor(rt.ctx, {
    schema: 1,
    run,
    files: run ? recordFiles(runDirOf(rt.ctx, run)) : {},
    log: { entries: log.entries, head: log.head },
    pending: false,
    sealed_at: rt.now.toISOString(),
    host: hostFingerprint(rt.ctx),
  });
}

/**
 * After the user has looked at what changed (`status` shows it) and chooses to continue: take the current
 * records and log as the new baseline. Logged. Another package that writes a record file of a run (an
 * approval, the file ledger) outside `withRunner` must call this (or `seal`) so its write is not a difference.
 */
export function resealRecords(rt: Runtime, run: string | null, reason: string): void {
  appendEvent(rt.smsaiDir, rt.lock, { event: "integrity.reseal", ...(run ? { run } : {}), detail: { reason: reason.slice(0, 200) } }, rt.now);
  seal(rt, run);
}
