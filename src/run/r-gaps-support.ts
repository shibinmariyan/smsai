// Shared fixture of the r-gaps-*.test.ts files: the runner library driven in a temp project (same shape as run.test.ts).
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTeamConfig, type TeamConfig } from "../config/index.ts";
import { runCheck } from "../gates/check.ts";
import { serializeDocument } from "../docs/frontmatter.ts";
import { tempDir } from "../test-support/tmp.ts";
import { acceptHandoff, addTask, createRunnerContext, runStart, stageStart, taskEventCommand, type ApprovalQuery, type ContextOptions, type ControlRecord, type PlanProfile, type RunnerContext } from "./index.ts";
import { hashPinnedFile } from "./inputs.ts";
import { runDirOf } from "./context.ts";

export const PLAN = "a".repeat(64);
export const NONE: PlanProfile = { areas: [], database: false, schema_changes: false, facts_stale: false };

export interface Fx {
  ctx: RunnerContext;
  dir: string;
  ext: string;
  approved: Set<string>;
  approve(q: Omit<ApprovalQuery, "task">): void;
  write(rel: string, text: string): void;
  smsai: string;
}

export function fixture(config: TeamConfig = loadTeamConfig(), extra: Partial<ContextOptions> = {}): Fx {
  const dir = tempDir("smsai-rgap-");
  const ext = tempDir("smsai-rgap-ext-");
  const approved = new Set<string>();
  const key = (s: string, r: string, h: string): string => `${s}|${r}|${h}`;
  const ctx = createRunnerContext({
    projectDir: dir, config, externalRoot: ext, projectId: "p1", initialised: () => true, gitChecks: false,
    approvals: { isApproved: (q) => approved.has(key(q.subject, q.ref, q.sha256)) },
    knownId: (id) => ["BR-PAY-001"].includes(id),
    now: () => new Date("2026-12-15T10:00:00Z"),
    ...extra,
  });
  return {
    ctx, dir, ext, approved, smsai: join(dir, ".smsai"),
    approve: (q) => void approved.add(key(q.subject, q.ref, q.sha256)),
    write: (rel, text) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); },
  };
}

export function must<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  assert.equal(r.ok, true, JSON.stringify((r as { message?: unknown }).message));
  return r as Extract<T, { ok: true }>;
}
export function refused(r: { ok: boolean; message: { id: string } }, id?: string): void {
  assert.equal(r.ok, false, "expected a refusal");
  if (id) assert.equal(r.message.id, id);
}

export function startRun(fx: Fx, tier = "small", profile = NONE, request = "add a payment endpoint"): { task: string; run: string } {
  const task = must(addTask(fx.ctx, request)).task.id;
  must(taskEventCommand(fx.ctx, task, "plan-presented"));
  fx.approve({ subject: "plan", ref: task, sha256: PLAN });
  const r = must(runStart(fx.ctx, { task, tier, planHash: PLAN, profile }));
  return { task, run: r.run };
}

export function record(attempt: string, inputs: Array<{ ref: string; sha256: string }>, over: Partial<ControlRecord> = {}): ControlRecord {
  return { schema: 1, attempt, inputs, changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [], ...over };
}
let seq = 0;
export function submit(fx: Fx, run: string, rec: ControlRecord): ReturnType<typeof acceptHandoff> {
  const rel = `agent-out/rg${++seq}.json`;
  fx.write(rel, JSON.stringify(rec));
  return acceptHandoff(fx.ctx, run, rel);
}
export function withReport(fx: Fx, stage: string, over: Partial<ControlRecord>): Partial<ControlRecord> {
  const kind = stage === "security-review" ? "security-report" : stage === "qa" ? "qa-report" : null;
  if (!kind || over.produced || over.outcome === "blocked") return over;
  const path = stage === "qa" ? "docs/qa/QA-1.md" : "docs/security/SEC-1.md";
  fx.write(path, `---json\n{"id":"${stage === "qa" ? "QA-1" : "SEC-1"}"}\n---\n# report\n`);
  return { ...over, changed_paths: [...(over.changed_paths ?? []), path], produced: [{ kind, path }] };
}
export function runStage(fx: Fx, run: string, stage: string, over: Partial<ControlRecord> = {}, agent?: string): ReturnType<typeof acceptHandoff> {
  const s = must(stageStart(fx.ctx, run, stage, agent ? { agent } : {}));
  return submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), withReport(fx, stage, over)));
}
export interface Chk { id: string; ok?: boolean; kind?: "command" | "secret-scan" }
export async function runWithChecks(fx: Fx, run: string, stage: string, over: Partial<ControlRecord>, checks: Chk[], agent?: string): Promise<ReturnType<typeof acceptHandoff>> {
  const s = must(stageStart(fx.ctx, run, stage, agent ? { agent } : {}));
  for (const c of checks) {
    await runCheck({ projectDir: fx.dir, runDir: runDirOf(fx.ctx, run), id: c.id, command: c.ok === false ? [process.execPath, "--no-such-flag"] : [process.execPath, "--version"], home: fx.ext, ...(c.kind ? { checkKind: c.kind } : {}) });
  }
  return submit(fx, run, record(s.attempt, s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), { check_runs: checks.map((c) => c.id), ...withReport(fx, stage, over) }));
}
export const SEC: Chk[] = [{ id: "sec-scan", kind: "secret-scan" }];
export const doc = (id: string): string => serializeDocument({ id }, `# ${id}\nbody\n`);
export function lldDone(fx: Fx, run: string): string {
  fx.write("docs/lld/LLD-1.md", doc("LLD-1"));
  must(runStage(fx, run, "lld", { changed_paths: ["docs/lld/LLD-1.md"], produced: [{ kind: "lld", path: "docs/lld/LLD-1.md" }] }));
  return "docs/lld/LLD-1.md";
}
export const IMPL = { changed_paths: ["src/a.ts", "docs/impl/IMPL-1.md"], produced: [{ kind: "impl-status" as const, path: "docs/impl/IMPL-1.md" }] };
export function implDone(fx: Fx, run: string): void {
  fx.write("docs/impl/IMPL-1.md", doc("IMPL-1"));
  must(runStage(fx, run, "implementation", IMPL));
}
export const approveDoc = (fx: Fx, path: string): void => fx.approve({ subject: "document", ref: path, sha256: hashPinnedFile(fx.dir, path)! });
export async function toSecurity(fx: Fx, run: string): Promise<void> {
  const lld = lldDone(fx, run);
  approveDoc(fx, lld);
  implDone(fx, run);
}
