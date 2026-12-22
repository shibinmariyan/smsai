// What every runner call needs, and the one wrapper that runs a call: lock, then the detective check
// against the copy outside the project, then the work, then a new copy (plan section 8, items 18 and 19).
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { appendEvent } from "../core/audit-log.ts";
import { acquireLock, LockBusyError, type Lock } from "../core/lock.ts";
import type { TeamConfig } from "../config/index.ts";
import type { Layer } from "../policy/layers.ts";
import type { IncompatibleItem } from "../upgrade/compat.ts";
import type { BaselineSuite } from "../gates/baseline.ts";
import type { LoadedSecretRules } from "../gates/secret-rules.ts";
import type { FalsePositiveMark, SecretFinding, UserSecretRule } from "../gates/secret-scan.ts";
import type { Rule } from "../policy/rules.ts";
import type { BudgetsConfig, UsageReadResult } from "../usage/index.ts";
import { checkVersions, migrateRun, type VersionDecision, type VersionSupport } from "../upgrade/check.ts";
import { checkIntegrity, markPending, seal } from "./integrity.ts";
import { msg, type RunnerMessage } from "./messages.ts";
import { activeRunTask, loadTasks } from "./tasks.ts";
import { refuse, type Ok, type Problem, type Refusal } from "./types.ts";

/**
 * The approval store is built later (B2). The runner only asks it one question: does a user approval record
 * exist for exactly this subject and hash? A consumed one-time approval still counts as "approved".
 */
export interface ApprovalQuery {
  /**
   * "plan": the work plan of a task; "document": a document by project-relative path; "flags": a handoff's injection flags;
   * "assumption": one assumption of a document (R61), the user accepting it as stated;
   * "request": a policy allow request or a deny-removal request (`R-xxxxxxxx`), approved for this user only.
   */
  subject: "plan" | "document" | "flags" | "assumption" | "request";
  /** Task id for a plan, project-relative path for a document, attempt id for flags, `<path>#<A-nnn>` for an assumption, `R-xxxxxxxx` for a request. */
  ref: string;
  /** Full SHA-256 (hex) of what was approved. */
  sha256: string;
  task: string;
  run?: string;
}
export interface ApprovalStore {
  isApproved(query: ApprovalQuery): boolean;
}

/**
 * What the secret scan needs from the user's side (plan section 8 item 16): the patterns the project added, the false-positive
 * marks the user approved, and a place to record that the user was shown the findings. Filled by the command layer; absent in
 * unit tests, which then scan with the built-in patterns only.
 */
export interface SecretSupport {
  /** `.smsai/secret-rules.json`; a file with problems loads no rules and stops the run. */
  load(): LoadedSecretRules;
  /** Marks for the findings the user has approved as false positives (file, line and value hash must match). */
  marks(findings: readonly SecretFinding[]): FalsePositiveMark[];
  /** Record these views as shown: `smsai approve secret` counts only for a view the runner printed. */
  shown(views: ReadonlyArray<{ subject: string; ref: string; sha256: string }>): void;
}

/**
 * The user's side of check-command script pins (plan section 8 item 10; decision 2026-12-21). Filled by the command layer;
 * absent in unit tests, where only the run-start pins apply and nothing can be accepted.
 */
export interface CheckScriptSupport {
  /** The scripts hash this user's latest approval of a project check-command request recorded; undefined when it recorded none. */
  approvedScripts(entryId: string, entryHash: string): string | undefined;
  /** Has the user accepted these scripts for this run (`smsai approve check-scripts <ref> --hash <h>`)? */
  accepted(ref: string, sha256: string): boolean;
  /** Record these views as shown: `smsai approve check-scripts` counts only for a view the runner printed. */
  shown(views: ReadonlyArray<{ subject: string; ref: string; sha256: string }>): void;
}

/** Documents of one kind that exist for the current run (the document package, B2, supplies the real one). */
export interface DocumentSource {
  find(kind: string): Array<{ path: string }>;
}

export interface RunnerContext {
  projectDir: string;
  config: TeamConfig;
  approvals: ApprovalStore;
  /** Folder that holds one sub-folder per project; the plan says `~/.smsai/projects`. Tests inject their own. */
  externalRoot: string;
  projectId: string;
  /** Replaces the default (documents registered by accepted handoffs of this run). */
  documents?: DocumentSource;
  /** True when a requirement, document or criterion id exists; with none given, every id citation is refused. */
  knownId?: (id: string) => boolean;
  /** Project initialised (facts confirmed)? Default: `.smsai/facts.json` exists. */
  initialised?: () => boolean;
  /** Failed verdicts on one review before the Lead must stop and ask the user (plan: three, configurable). */
  maxFixRounds: number;
  /** The project is a git repository the runner controls: it creates the task branch at run start and evaluates the trivial gates (plan sections 3 and 6). Off only for unit tests of the engine without a repository. */
  gitChecks: boolean;
  /** The policy layers in force (organisation, pack, project with this user's approvals); its hash goes in the audit log at run start. Absent: no policy hash is recorded. */
  policyLayers?: () => Layer[];
  /** Rules added from the chat whose file still has the recorded hash (status `ok`), parsed. Absent: no rules are loaded. */
  loadRules?: () => LoadedRule[];
  /** The `budgets` of `smsai.json`, validated; throws `BudgetConfigError` when it is not valid. Absent: nothing is enforced. */
  budgets?: () => BudgetsConfig;
  /** The host's usage records. Absent: not available (only the counted fallback limits apply). */
  usageRecords?: () => UsageReadResult;
  /** The secret scan's user rules, false-positive marks and shown records. Absent: built-in patterns only, no marks. */
  secrets?: SecretSupport;
  /** Script pins of the policy check commands: the user's approvals and acceptances. Absent: run-start pins only. */
  checkScripts?: CheckScriptSupport;
  /** The full-suite command for the run-start baseline (R47); null: the project has no suite. Absent: no baseline is run or recorded. */
  baselineSuite?: () => BaselineSuite | null;
  /** Skills, rules and policy files whose `requires_smsai` excludes the installed SMSAI (R10): recorded at run start, named in the report. Absent: not checked. */
  incompatibleItems?: () => IncompatibleItem[];
  /** Approvals no recorded view backs (R58): checked at every runner call next to the integrity check. Absent: not checked. */
  unseenApprovals?: () => Problem[];
  /** The installed SMSAI version, for the version checks and the run's version record (R10). Absent: no version check. */
  versions?: VersionSupport;
  /** Most staged files the trivial tier may commit (plan section 3: "the limit in config (default 3)"). */
  trivialMaxFiles: number;
  now: () => Date;
  /** Names the holder in the lock file. */
  command: string;
}

/** A rule the runner may give to an agent. */
export interface LoadedRule {
  id: string;
  /** Project-relative path of the rule file. */
  path: string;
  sha256: string;
  rule: Pick<Rule, "roles" | "stages" | "triggers">;
}

export interface ContextOptions {
  projectDir: string;
  config: TeamConfig;
  approvals: ApprovalStore;
  externalRoot?: string;
  projectId?: string;
  documents?: DocumentSource;
  knownId?: (id: string) => boolean;
  initialised?: () => boolean;
  maxFixRounds?: number;
  gitChecks?: boolean;
  trivialMaxFiles?: number;
  policyLayers?: () => Layer[];
  loadRules?: () => LoadedRule[];
  budgets?: () => BudgetsConfig;
  usageRecords?: () => UsageReadResult;
  secrets?: SecretSupport;
  checkScripts?: CheckScriptSupport;
  baselineSuite?: () => BaselineSuite | null;
  incompatibleItems?: () => IncompatibleItem[];
  unseenApprovals?: () => Problem[];
  versions?: VersionSupport;
  now?: () => Date;
  command?: string;
}

/** Stable id for a project that has none: a hash of its real path. */
export function defaultProjectId(projectDir: string): string {
  return createHash("sha256").update(realpathSync(projectDir)).digest("hex").slice(0, 16);
}

export function createRunnerContext(o: ContextOptions): RunnerContext {
  return {
    projectDir: o.projectDir,
    config: o.config,
    approvals: o.approvals,
    externalRoot: o.externalRoot ?? join(homedir(), ".smsai", "projects"),
    projectId: o.projectId ?? defaultProjectId(o.projectDir),
    ...(o.documents ? { documents: o.documents } : {}),
    ...(o.knownId ? { knownId: o.knownId } : {}),
    ...(o.initialised ? { initialised: o.initialised } : {}),
    ...(o.policyLayers ? { policyLayers: o.policyLayers } : {}),
    ...(o.loadRules ? { loadRules: o.loadRules } : {}),
    ...(o.budgets ? { budgets: o.budgets } : {}),
    ...(o.usageRecords ? { usageRecords: o.usageRecords } : {}),
    ...(o.secrets ? { secrets: o.secrets } : {}),
    ...(o.checkScripts ? { checkScripts: o.checkScripts } : {}),
    ...(o.baselineSuite ? { baselineSuite: o.baselineSuite } : {}),
    ...(o.incompatibleItems ? { incompatibleItems: o.incompatibleItems } : {}),
    ...(o.unseenApprovals ? { unseenApprovals: o.unseenApprovals } : {}),
    ...(o.versions ? { versions: o.versions } : {}),
    maxFixRounds: o.maxFixRounds ?? 3,
    gitChecks: o.gitChecks ?? true,
    trivialMaxFiles: o.trivialMaxFiles ?? 3,
    now: o.now ?? (() => new Date()),
    command: o.command ?? "smsai",
  };
}

export const smsaiDirOf = (ctx: RunnerContext): string => join(ctx.projectDir, ".smsai");
export const runDirOf = (ctx: RunnerContext, run: string): string => join(smsaiDirOf(ctx), "runs", run);

/** Held while one runner call works. */
export interface Runtime {
  ctx: RunnerContext;
  lock: Lock;
  smsaiDir: string;
  now: Date;
}

/** The catalog message for a refused version decision (literal ids, so the catalog test can see them). */
export function versionMessage(d: Exclude<VersionDecision, { ok: true }>): RunnerMessage {
  switch (d.id) {
    case "version.refused.requires": return msg("version.refused.requires", d.params);
    case "version.refused.upgrade-needed": return msg("version.refused.upgrade-needed", d.params);
    case "version.refused.schema-newer": return msg("version.refused.schema-newer", d.params);
    case "version.stopped.major-run": return msg("version.stopped.major-run", d.params);
  }
}

/**
 * Run one runner call. Under the runner's lock it first compares the run's records and the audit log with
 * the copy outside the project and stops on any difference; it marks the copy "in progress" before the
 * work and renews it after, so a kill in between is recognised as an interrupted call, not as tampering.
 */
export function withRunner<T extends object>(ctx: RunnerContext, fn: (rt: Runtime) => Ok<T> | Refusal, opts: { abortsRun?: boolean } = {}): Ok<T> | Refusal {
  const smsaiDir = smsaiDirOf(ctx);
  let lock: Lock;
  try {
    lock = acquireLock(smsaiDir, { command: ctx.command });
  } catch (err) {
    if (err instanceof LockBusyError) return refuse(msg("runner.busy", { holder: err.holder ? `pid ${err.holder.pid}` : "another command" }));
    throw err;
  }
  try {
    const rt: Runtime = { ctx, lock, smsaiDir, now: ctx.now() };
    if (lock.tookOver) {
      appendEvent(smsaiDir, lock, { event: "lock.takeover", detail: { pid: lock.tookOver.pid } }, rt.now);
    }
    // R10: versions come first, so a newer file or a newer SMSAI is named before anything else is read as damage. A task list
    // this SMSAI cannot read is itself a version finding, so it is checked before the list is loaded.
    const early = ctx.versions ? checkVersions(ctx.versions, ctx.projectDir, null) : null;
    if (early && !early.ok) return refuse(versionMessage(early));
    const active = activeRunTask(loadTasks(smsaiDir));
    const ver = ctx.versions ? checkVersions(ctx.versions, ctx.projectDir, active?.run ? { id: active.run, dir: runDirOf(ctx, active.run) } : null) : null;
    // Aborting is the one way out of a run a major upgrade stopped ("finish it on the old version or abort it").
    if (ver && !ver.ok && !(opts.abortsRun && ver.id === "version.stopped.major-run")) return refuse(versionMessage(ver));
    const report = checkIntegrity(ctx, active?.run ?? null);
    if (!report.ok) return refuse(report.message!, report.problems);
    // R58: an approval no view backs stops the run next to the integrity check, until the user has looked.
    const unseen = ctx.unseenApprovals?.() ?? [];
    if (unseen.length > 0) return refuse(msg("integrity.stopped.approvals", { count: unseen.length, first: `${unseen[0]!.at ?? ""}: ${unseen[0]!.message}`.slice(0, 200) }), unseen);
    if (report.interrupted) {
      appendEvent(smsaiDir, lock, { event: "integrity.recovered", detail: { files: report.forgiven } }, rt.now);
    }
    markPending(rt, active?.run ?? null);
    try {
      // R10: after a patch or minor upgrade the active run's state is migrated here, inside the call, so the new copy is sealed.
      if (ver?.ok && ver.migrate && ctx.versions && active?.run) {
        const files = migrateRun(ctx.versions, runDirOf(ctx, active.run));
        if (files.length > 0) appendEvent(smsaiDir, lock, { event: "run.migrate", run: active.run, detail: { to: ctx.versions.installed, files: files.join("; ").slice(0, 300) } }, rt.now);
      }
      return fn(rt);
    } finally {
      const after = activeRunTask(loadTasks(smsaiDir));
      seal(rt, after?.run ?? null);
    }
  } finally {
    lock.release();
  }
}

/** Like `withRunner` but without the detective check: only for `acceptCurrentRecords`, after the user has looked. */
export function withRunnerUnchecked<T extends object>(ctx: RunnerContext, fn: (rt: Runtime) => Ok<T> | Refusal): Ok<T> | Refusal {
  let lock: Lock;
  try {
    lock = acquireLock(smsaiDirOf(ctx), { command: ctx.command });
  } catch (err) {
    if (err instanceof LockBusyError) return refuse(msg("runner.busy", { holder: err.holder ? `pid ${err.holder.pid}` : "another command" }));
    throw err;
  }
  try {
    return fn({ ctx, lock, smsaiDir: smsaiDirOf(ctx), now: ctx.now() });
  } finally {
    lock.release();
  }
}
