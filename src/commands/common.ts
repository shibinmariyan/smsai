// Shared plumbing of the CLI commands: argument parsing, output, the runner context and the approval store.
// Exit codes: 0 done, 1 refused (a gate or check said no), 2 usage or unreadable input (plan section 2).
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { loadTeamConfig, loadSmsaiConfig, DEFAULT_DOCS_DIR, type TeamConfig } from "../config/index.ts";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import { parseDocument } from "../docs/frontmatter.ts";
import { FACTS_PATH } from "../init/facts.ts";
import { loadDocuments, readQuestions, wasShown, QUESTIONS_FILE } from "../documents/index.ts";
import { findIncompatible } from "../upgrade/compat.ts";
import type { BaselineSuite } from "../gates/baseline.ts";
import { sandboxSpec, type SandboxSpec } from "../gates/sandbox.ts";
import { pathPolicyOf } from "../hosts/claude-code/adapter.ts";
import { protectedWrites } from "../hosts/opencode/config.ts";
import { loadSecretRules, marksFromApprovals } from "../gates/secret-rules.ts";
import { unseenApprovals, unseenDocumentApprovals } from "../gates/record-check.ts";
import { createRunnerContext, defaultProjectId, type ApprovalQuery, type ApprovalStore, type Problem, type RunnerContext, type RunnerMessage } from "../run/index.ts";
import { CHECK_SCRIPTS_SUBJECT } from "../gates/check-scripts.ts";
import type { CheckScriptSupport, LoadedRule, SecretSupport } from "../run/context.ts";
import type { PolicyFile } from "../policy/layers.ts";
import { inspectRule } from "../policy/rules.ts";
import { parseBudgets, type BudgetsConfig } from "../usage/index.ts";
import { readProjectUsage } from "../hosts/registry.ts";
import { budgetCeiling } from "../policy/kinds.ts";
import { listRules } from "./rule.ts";
import { loadLayers } from "./governance.ts";

export interface Io {
  out(line: string): void;
  err(line: string): void;
  env: NodeJS.ProcessEnv;
  /** The whole of standard input (the plan text for `approval-view plan`). Absent when the host gives none. */
  stdin?: () => string;
  /**
   * Ask the person at the terminal one question and return their answer, or null when there is no terminal (an agent's
   * shell, a pipe, CI). Only a real terminal on both standard input and output gets the question.
   */
  ask?: (question: string) => string | null;
}

export type Handler = (args: string[], io: Io) => number | Promise<number>;

/** A bad command line: exit 2, one line on stderr. */
export class UsageError extends Error {}

export const BASE_OPTIONS = {
  project: { type: "string" },
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const satisfies ParseArgsOptionsConfig;

export function parse<O extends ParseArgsOptionsConfig>(args: string[], options: O): ReturnType<typeof parseArgs<{ options: O & typeof BASE_OPTIONS; allowPositionals: true; strict: true; args: string[] }>> {
  try {
    return parseArgs({ args, options: { ...BASE_OPTIONS, ...options }, allowPositionals: true, strict: true });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
}

export const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The installed version, read from package.json when the command runs (never baked in). */
export function packageVersion(): string {
  return (JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")) as { version: string }).version;
}

export const sha256 = (data: string | Buffer): string => createHash("sha256").update(data).digest("hex");
export const FULL_HASH = /^[0-9a-f]{64}$/;

export function projectDirOf(values: { project?: string | undefined }): string {
  return resolve(values.project ?? ".");
}

/** `~/.smsai`, or `$SMSAI_HOME` (tests and unusual machines). */
export function smsaiHome(io: Io): string {
  return io.env["SMSAI_HOME"] ? resolve(io.env["SMSAI_HOME"]) : join(homedir(), ".smsai");
}

export function userName(io: Io): string {
  return io.env["SMSAI_USER"] || userInfo().username;
}

export function requireArg(v: string | undefined, name: string): string {
  if (v === undefined || v === "") throw new UsageError(`missing ${name}`);
  return v;
}

// ---- output --------------------------------------------------------------------------------------------------

export interface Outcome {
  ok: boolean;
  message: RunnerMessage;
  problems?: Problem[];
}

/** Print a runner result: the catalog text, then problems, one per line; `--json` prints the whole object. */
export function print(io: Io, json: boolean | undefined, r: Outcome, extra: string[] = []): number {
  if (json) {
    io.out(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 1;
  }
  io.out(r.message.text);
  if (!r.ok) for (const p of r.problems ?? []) io.out(`  ${p.at ? `${p.at}: ` : ""}${p.message}`);
  else for (const l of extra) io.out(l);
  return r.ok ? 0 : 1;
}

export const cliMessage = (id: string, text: string): RunnerMessage => ({ id, text, params: {} });
export const refusal = (id: string, text: string, problems: Problem[] = []): Outcome => ({ ok: false, message: cliMessage(id, text), problems });

// ---- project state -------------------------------------------------------------------------------------------

export const CONFIRMED_PATH = ".smsai/facts-confirmed.json";

interface Confirmed { schema: 1; facts_sha256: string; by: string; at: string }

export function factsHash(projectDir: string): string | null {
  const p = join(projectDir, FACTS_PATH);
  return existsSync(p) ? sha256(readFileSync(p)) : null;
}

/** Facts are confirmed when the user's record names the exact bytes of the current `facts.json`. */
export function factsConfirmed(projectDir: string): boolean {
  const h = factsHash(projectDir);
  const f = join(projectDir, CONFIRMED_PATH);
  if (!h || !existsSync(f)) return false;
  try {
    return (readJson(f) as Confirmed).facts_sha256 === h;
  } catch {
    return false;
  }
}

export function docsDirOf(projectDir: string): string {
  const f = join(projectDir, ".smsai", "smsai.json");
  return join(projectDir, existsSync(f) ? loadSmsaiConfig(f).docs : DEFAULT_DOCS_DIR);
}

export function loadTeam(projectDir: string): TeamConfig {
  const dir = join(projectDir, ".smsai");
  if (!existsSync(join(dir, "agents.json"))) throw new UsageError(`${join(dir, "agents.json")} not found: run \`smsai setup\` first`);
  return loadTeamConfig(dir);
}

// ---- approval records ----------------------------------------------------------------------------------------

interface ApprovalRecord { subject: string; ref: string; sha256: string; task: string; run?: string; tier?: string; /** A check-command request: the hash of the scripts it ran when approved. */ scripts?: string; by: string; at: string }
interface ShownRecord { subject: string; ref: string; sha256: string; at: string; /** Policy in force when a plan or flag view was shown (R45); an approval after a change is refused. */ policy?: string }
interface ApprovalsFile { schema: 1; approvals: ApprovalRecord[]; shown: ShownRecord[] }

/** Plan section 8, item 11: `~/.smsai/approvals/<project>.json`, written only by `smsai approve` and `approval-view`. */
export function approvalsPath(io: Io, projectDir: string): string {
  return join(smsaiHome(io), "approvals", `${defaultProjectId(projectDir)}.json`);
}

function readApprovals(file: string): ApprovalsFile {
  if (!existsSync(file)) return { schema: 1, approvals: [], shown: [] };
  const v = readJson(file) as ApprovalsFile;
  if (!v || v.schema !== 1 || !Array.isArray(v.approvals) || !Array.isArray(v.shown)) throw new Error(`${file}: not a schema 1 approvals file`);
  return v;
}

/** What a plan or flags approval is bound to: the project policy file and the organisation file, as bytes (R45). */
export function policyStamp(io: Io, projectDir: string): string {
  const h = createHash("sha256");
  for (const f of [join(projectDir, ".smsai", "policy.json"), join(smsaiHome(io), "org", "policy.json")]) h.update(existsSync(f) ? readFileSync(f) : "(none)").update("\0");
  return h.digest("hex");
}
const POLICY_BOUND = new Set(["plan", "flags"]);

export function recordShown(io: Io, projectDir: string, rec: Omit<ShownRecord, "at" | "policy">, at: Date): void {
  const file = approvalsPath(io, projectDir);
  const f = readApprovals(file);
  f.shown.push({ ...rec, at: at.toISOString(), ...(POLICY_BOUND.has(rec.subject) ? { policy: policyStamp(io, projectDir) } : {}) });
  writeJsonAtomic(file, f);
}

export function wasShownRecord(io: Io, projectDir: string, subject: string, ref: string, hash: string): boolean {
  const stamp = POLICY_BOUND.has(subject) ? policyStamp(io, projectDir) : null;
  return readApprovals(approvalsPath(io, projectDir)).shown.some((s) => s.subject === subject && s.ref === ref && s.sha256 === hash && (s.policy === undefined || s.policy === stamp));
}

/** The tier the user approved with a plan (`approve plan <task> --tier <t>`), `undefined` when the plan was approved without one; `null` when no approval exists. */
export function approvedPlanTier(io: Io, projectDir: string, task: string, hash: string): string | undefined | null {
  const a = readApprovals(approvalsPath(io, projectDir)).approvals.filter((x) => x.subject === "plan" && x.ref === task && x.sha256 === hash);
  if (a.length === 0) return null;
  return a[a.length - 1]!.tier;
}

/** The latest approval of a plan at this hash: its tier (absent when approved without one) and time; null when there is none. */
export function approvedPlanRecord(io: Io, projectDir: string, task: string, hash: string): { tier: string | undefined; at: string } | null {
  const a = readApprovals(approvalsPath(io, projectDir)).approvals.filter((x) => x.subject === "plan" && x.ref === task && x.sha256 === hash);
  const last = a[a.length - 1];
  return last ? { tier: last.tier, at: last.at } : null;
}

/** Plans the runner stored from the approval view live here, named by their own hash (the Lead cannot write `.smsai/`). */
export const PLANS_DIR = ".smsai/plans";
export const planPath = (projectDir: string, hash: string): string => join(projectDir, PLANS_DIR, `${hash}.md`);

export function addApprovalRecord(io: Io, projectDir: string, rec: Omit<ApprovalRecord, "by" | "at">, at: Date): void {
  const file = approvalsPath(io, projectDir);
  const f = readApprovals(file);
  f.approvals.push({ ...rec, by: userName(io), at: at.toISOString() });
  writeJsonAtomic(file, f);
}

/**
 * The store the run engine asks. A plan or a flag set counts when `smsai approve` recorded that subject, ref and hash;
 * a document counts when its own front matter carries an approval whose hash is its current body hash (R32).
 */
export function approvalStore(io: Io, projectDir: string): ApprovalStore {
  return {
    isApproved(q: ApprovalQuery): boolean {
      if (q.subject === "document") {
        const p = join(projectDir, q.ref);
        if (!existsSync(p)) return false;
        try {
          const a = parseDocument(readFileSync(p, "utf8"), q.ref).meta["approved"] as { hash?: string } | undefined;
          return a?.hash === q.sha256;
        } catch {
          return false;
        }
      }
      const file = approvalsPath(io, projectDir);
      return readApprovals(file).approvals.some((a) => a.subject === q.subject && a.ref === q.ref && a.sha256 === q.sha256);
    },
  };
}

const KNOWN_ID = /\b(?:BR-[A-Z][A-Z0-9]*-\d{3,}(?:\.AC\d+)?|FEAT-\d+|Q-\d{3,}|(?:BRD|TDD|LLD|TS|IMPL|QA|SEC|BUG)-\d{6})\b/g;

/**
 * An id is known when a document carries it (as its own id or in its text), a document declares it in its front matter
 * (a criterion it `covers`, such as `AC-1` on the small tier, or an assumption id `A-001`), or the open-questions
 * register lists it. Read once, on first use. (Gate runs 2026-12-23/24: 45 of 71 had a handoff rejected for citing a
 * criterion or assumption id the LLD itself declared.)
 */
export function knownIdFn(projectDir: string): (id: string) => boolean {
  let ids: Set<string> | null = null;
  return (id) => {
    if (!ids) {
      ids = new Set();
      const docsDir = docsDirOf(projectDir);
      for (const d of loadDocuments(docsDir).docs) {
        ids.add(d.id);
        const covers = d.meta["covers"];
        if (Array.isArray(covers)) for (const c of covers) if (typeof c === "string" && /^[A-Za-z][\w.-]{0,40}$/.test(c)) ids.add(c);
        const assumptions = d.meta["assumptions"];
        if (Array.isArray(assumptions)) for (const a of assumptions) if (a && typeof a === "object" && typeof (a as { id?: unknown }).id === "string" && /^A-\d{3,}$/.test((a as { id: string }).id)) ids.add((a as { id: string }).id);
        for (const m of d.body.matchAll(KNOWN_ID)) {
          ids.add(m[0]);
          ids.add(m[0].replace(/\.AC\d+$/, ""));
        }
      }
      for (const q of readQuestions(join(docsDir, QUESTIONS_FILE))) ids.add(q.id);
    }
    return ids.has(id);
  };
}

/** The organisation policy layer (`~/.smsai/org/policy.json`, set by an admin outside the chat), or null. */
export function loadOrgPolicy(io: Io): PolicyFile | null {
  const f = join(smsaiHome(io), "org", "policy.json");
  return existsSync(f) ? (readJson(f) as PolicyFile) : null;
}
/** The pack's own policy layer, or null. */
export function loadPackPolicy(): PolicyFile | null {
  const f = join(PACKAGE_ROOT, "templates", "config", "policy.json");
  return existsSync(f) ? (readJson(f) as PolicyFile) : null;
}

/** The validated `budgets` of `smsai.json` ({} when absent). Throws `BudgetConfigError`; callers decide how loudly. */
export function budgetsOf(projectDir: string, ceiling?: BudgetsConfig) {
  const f = join(projectDir, ".smsai", "smsai.json");
  return parseBudgets(existsSync(f) ? loadSmsaiConfig(f).budgets : undefined, ceiling);
}

/** The budgets in force: `smsai.json`, lowered by the policy layers' `budgets` entries (a policy only lowers). */
export function effectiveBudgets(io: Io, projectDir: string): BudgetsConfig {
  return budgetsOf(projectDir, budgetCeiling(loadLayers(io, projectDir, { pack: loadPackPolicy(), organisation: loadOrgPolicy(io), installed: packageVersion() })));
}

/** Rules added from the chat whose file still has the recorded hash and parses; the others are not loaded. */
function loadedRules(projectDir: string): LoadedRule[] {
  const out: LoadedRule[] = [];
  for (const s of listRules(projectDir)) {
    if (s.status !== "ok") continue;
    const path = `.smsai/rules/${s.id}.md`;
    const insp = inspectRule(readFileSync(join(projectDir, path)), path);
    if (!insp.rule) continue;
    out.push({ id: s.id, path, sha256: s.sha256, rule: { roles: s.roles, stages: s.stages, triggers: insp.rule.triggers } });
  }
  return out;
}

/** Approval records as the runner reads them (the user's approvals and the views shown), for the checks that need both. */
export function approvalRecords(io: Io, projectDir: string): { approvals: ApprovalRecord[]; shown: ShownRecord[] } {
  const f = readApprovals(approvalsPath(io, projectDir));
  return { approvals: f.approvals, shown: f.shown };
}

/** The secret scan's user side for this project: rules file, the user's false-positive marks, and the shown records. */
export function secretSupport(io: Io, projectDir: string): SecretSupport {
  return {
    load: () => loadSecretRules(projectDir),
    marks: (findings) => marksFromApprovals(findings, readApprovals(approvalsPath(io, projectDir)).approvals),
    shown: (views) => {
      const now = new Date();
      for (const v of views) if (!wasShownRecord(io, projectDir, v.subject, v.ref, v.sha256)) recordShown(io, projectDir, { subject: v.subject, ref: v.ref, sha256: v.sha256 }, now);
    },
  };
}

/** Check-command script pins, the user's side: the scripts recorded with a request approval, run acceptances, shown records. */
export function checkScriptSupport(io: Io, projectDir: string): CheckScriptSupport {
  return {
    approvedScripts: (entryId, entryHash) => {
      const a = readApprovals(approvalsPath(io, projectDir)).approvals.filter((x) => x.subject === "request" && x.ref === entryId && x.sha256 === entryHash);
      return a[a.length - 1]?.scripts;
    },
    accepted: (ref, sha256) => readApprovals(approvalsPath(io, projectDir)).approvals.some((x) => x.subject === CHECK_SCRIPTS_SUBJECT && x.ref === ref && x.sha256 === sha256),
    shown: (views) => {
      const now = new Date();
      for (const v of views) if (!wasShownRecord(io, projectDir, v.subject, v.ref, v.sha256)) recordShown(io, projectDir, { subject: v.subject, ref: v.ref, sha256: v.sha256 }, now);
    },
  };
}

/** R58: approvals (the user's records and document front matter) that no recorded view backs. Empty when all are backed. */
export function unseenApprovalProblems(io: Io, projectDir: string): Problem[] {
  const { approvals, shown } = approvalRecords(io, projectDir);
  const out = unseenApprovals(approvals, shown);
  try {
    const smsaiDir = join(projectDir, ".smsai");
    const docs = loadDocuments(docsDirOf(projectDir)).docs.map((d) => ({ id: d.id, approvedHash: d.approved?.hash }));
    out.push(...unseenDocumentApprovals(docs, (id, hash) => wasShown(smsaiDir, id, hash)));
  } catch {
    /* unreadable documents are reported by `doctor`, not here */
  }
  return out;
}

/**
 * The runner's own sandbox for a check command (m4/PLAN.md S1): the project's protected paths read-only and its
 * read-denied paths hidden, from the pack's and the project's policy (the layers the host settings use too). Network
 * stays off unless the confirmed command says `"network": true` in facts.json.
 */
export function checkSandboxOf(projectDir: string, home: string, network: boolean): SandboxSpec {
  const read = (rel: string): string | null => {
    const f = join(projectDir, rel);
    return existsSync(f) ? readFileSync(f, "utf8") : null;
  };
  const pp = pathPolicyOf({ read });
  const relOnly = (p: string): string => p.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
  const hidden = pp.readDenied.map(relOnly).filter((p) => p && !p.startsWith("/") && !p.startsWith("~") && !p.split("/").includes(".."));
  return sandboxSpec({ root: projectDir, home, readOnlyGlobs: protectedWrites(pp), hiddenGlobs: hidden.flatMap((p) => (/[*?[]/.test(p) ? [p] : [p, `${p}/**`])), network });
}

/** The suite for the run-start baseline (R47): the first `test` command of the confirmed facts, run in its folder; null when there is none. */
export function baselineSuiteOf(io: Io, projectDir: string): BaselineSuite | null {
  if (!factsConfirmed(projectDir)) return null;
  let facts: { commands?: Array<{ value: { kind: string; command: string; cwd?: string; network?: boolean } }> };
  try {
    facts = readJson(join(projectDir, FACTS_PATH)) as typeof facts;
  } catch {
    return null;
  }
  const test = facts.commands?.find((c) => c.value.kind === "test");
  if (!test) return null;
  const home = join(smsaiHome(io), "projects", defaultProjectId(realpathSync(projectDir)), "check-home");
  mkdirSync(home, { recursive: true });
  return { command: test.value.command, ...(test.value.cwd ? { cwd: join(projectDir, test.value.cwd) } : { cwd: projectDir }), home, sandbox: checkSandboxOf(projectDir, home, test.value.network === true) };
}

/** The runner context every runner command uses. */
export function runnerContext(io: Io, projectDir: string, command: string): RunnerContext {
  const real = realpathSync(projectDir);
  return createRunnerContext({
    projectDir,
    config: loadTeam(projectDir),
    approvals: approvalStore(io, projectDir),
    externalRoot: join(smsaiHome(io), "projects"),
    projectId: defaultProjectId(real),
    initialised: () => factsConfirmed(projectDir),
    knownId: knownIdFn(projectDir),
    policyLayers: () => loadLayers(io, projectDir, { pack: loadPackPolicy(), organisation: loadOrgPolicy(io), installed: packageVersion() }),
    loadRules: () => loadedRules(projectDir),
    budgets: () => effectiveBudgets(io, projectDir),
    usageRecords: () => readProjectUsage(projectDir),
    secrets: secretSupport(io, projectDir),
    checkScripts: checkScriptSupport(io, projectDir),
    baselineSuite: () => baselineSuiteOf(io, projectDir),
    incompatibleItems: () => findIncompatible(projectDir, packageVersion(), join(smsaiHome(io), "org", "policy.json")),
    unseenApprovals: () => unseenApprovalProblems(io, projectDir),
    versions: { installed: packageVersion() },
    command,
  });
}
