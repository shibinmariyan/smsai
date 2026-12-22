// Shared steps of the G2 command tests (re-plan after an R49 stop, assumption approvals), driven through the real CLI.
import assert from "node:assert/strict";
import { serializeDocument } from "../docs/frontmatter.ts";
import { approvePlan, fixture, git, SAMPLE_PROJECT, type Fx } from "./fixture.ts";

export const must = (r: { code: number; out: string; err: string }): string => {
  assert.equal(r.code, 0, `${r.out}\n${r.err}`);
  return r.out;
};

/** A confirmed project with task T-0001 planned, its plan approved for `tier`, and the run started. Returns the plan hash. */
export async function started(tier = "small", approveBeforeStart = true): Promise<{ fx: Fx; plan: string }> {
  const fx = fixture(SAMPLE_PROJECT);
  must(await fx.cli("setup"));
  must(await fx.cli("init", "--scan"));
  must(await fx.cli("init", "--confirm", "--hash", (await fx.json<{ sha256: string }>("init", "--scan")).sha256));
  must(await fx.cli("sync"));
  must(await fx.cli("tasks", "add", "add a greeting function"));
  must(await fx.cli("task", "T-0001", "--event", "plan-presented"));
  const plan = await approvePlan(fx, "T-0001", "# Plan\n- lld, implementation, security-review, qa\n", tier);
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", "setup smsai");
  if (approveBeforeStart) must(await fx.cli("run", "start", "--task", "T-0001", "--tier", tier, "--plan-hash", plan));
  return { fx, plan };
}

let n = 0;
/** Start a stage and hand it off with the given record fields; returns the CLI result of `handoff check`. */
export async function stageAndHandoff(fx: Fx, stage: string, over: Record<string, unknown>, agent?: string): Promise<{ code: number; out: string; err: string; attempt: string; record: string }> {
  const s = await fx.json<{ attempt: string; inputs: Array<{ ref: string; sha256: string }> }>("stage", "start", stage, ...(agent ? ["--agent", agent] : []));
  const record = `agent-out/g2-${++n}.json`;
  fx.write(record, JSON.stringify({ schema: 1, attempt: s.attempt, inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })), changed_paths: [], outcome: "done", findings: [], blockers: [], injection_flags: [], citations: [], check_runs: [], ...over }));
  const r = await fx.cli("handoff", "check", record);
  return { ...r, attempt: s.attempt, record };
}

/** The architect's LLD (`meta` goes into its front matter), handed off and approved by the user. */
export async function lldDone(fx: Fx, meta: Record<string, unknown> = {}): Promise<string> {
  const path = "docs/lld/LLD-000001.md";
  fx.write(path, serializeDocument({ id: "LLD-000001", ...meta }, "# LLD\nbody\n"));
  must(await stageAndHandoff(fx, "lld", { changed_paths: [path], produced: [{ kind: "lld", path }] }));
  return path;
}

export async function approveDoc(fx: Fx, id: string): Promise<string> {
  const hash = must(await fx.cli("approval-view", id)).match(/Body hash \(sha256\): ([0-9a-f]{64})/)![1]!;
  must(await fx.cli("approve", id, "--hash", hash));
  return hash;
}
