// Helpers for the end-to-end tests: they play the Lead and the agents by calling the real CLI and writing the documents
// and handoff records those agents would write. No model is involved.
import assert from "node:assert/strict";
import { fixture, git, type Fx } from "../commands/fixture.ts";

export { fixture, git, type Fx };
export type Res = { code: number; out: string; err: string };

/** The command output when it succeeded, else a failed assertion that shows everything. */
export const must = (r: Res, what = ""): string => {
  assert.equal(r.code, 0, `${what}\n${r.out}\n${r.err}`);
  return r.out;
};

/** The command refused (exit 1) with this text. */
export function refused(r: Res, re: RegExp): void {
  assert.equal(r.code, 1, `expected a refusal\n${r.out}\n${r.err}`);
  assert.match(r.out, re);
}

export const sha = (fx: Fx, ...args: string[]): string => git(fx.dir, ...args).trim();

/** Front matter + body, in the `---json` form the templates use. */
export const doc = (meta: Record<string, unknown>, body: string): string => `---json\n${JSON.stringify(meta, null, 2)}\n---\n${body}`;

export interface Started {
  attempt: string;
  stage?: string;
  inputs: Array<{ ref: string; sha256: string; name?: string; kind?: string }>;
}

/** Submit a handoff record for a started stage, the way the agent's `smsai handoff check <file>` does. */
export class Agents {
  private n = 0;
  readonly fx: Fx;
  constructor(fx: Fx) {
    this.fx = fx;
  }

  /** `stage start`, then (optionally) the agent's own work (`prep`, which returns the check-run ids it made), then the handoff. */
  async stage(stage: string, over: Record<string, unknown> = {}, prep?: (s: Started) => Promise<string[] | void>): Promise<{ started: Started; handoff: Res }> {
    const started = await this.start(stage);
    const checks = prep ? await prep(started) : undefined;
    return { started, handoff: await this.handoff(started, over, checks ?? undefined) };
  }

  async start(stage: string): Promise<Started> {
    const r = await this.fx.cli("stage", "start", stage, "--json");
    assert.equal(r.code, 0, `stage start ${stage}\n${r.out}\n${r.err}`);
    return JSON.parse(r.out) as Started;
  }

  async handoff(s: Started, over: Record<string, unknown> = {}, checks?: string[]): Promise<Res> {
    const rec = {
      schema: 1,
      attempt: s.attempt,
      inputs: s.inputs.map((i) => ({ ref: i.ref, sha256: i.sha256 })),
      changed_paths: [],
      outcome: "done",
      findings: [],
      blockers: [],
      injection_flags: [],
      citations: [],
      check_runs: checks ?? [],
      ...over,
    };
    this.fx.write(`agent-out/handoff-${++this.n}.json`, JSON.stringify(rec));
    return this.fx.cli("handoff", "check", `agent-out/handoff-${this.n}.json`);
  }

  /** The user's approval of a document: show it (the runner prints the hash), then approve that hash. Returns the hash. */
  async approveDoc(id: string): Promise<string> {
    const view = must(await this.fx.cli("approval-view", id), `approval-view ${id}`);
    const h = view.match(/Body hash \(sha256\): ([0-9a-f]{64})/)?.[1];
    assert.ok(h, `no body hash in the approval view of ${id}:\n${view}`);
    must(await this.fx.cli("approve", id, "--hash", h), `approve ${id}`);
    return h;
  }

  /** The user's approval of the plan (shown on stdin, as the Lead does). Returns the plan hash. */
  async approvePlan(task: string, text: string, tier: string): Promise<string> {
    const v = must(await this.fx.cliIn(text, "approval-view", "plan", task), "approval-view plan");
    const h = v.match(/Plan hash \(sha256\): ([0-9a-f]{64})/)?.[1];
    assert.ok(h, v);
    must(await this.fx.cli("approve", "plan", task, "--hash", h, "--tier", tier), "approve plan");
    return h;
  }
}

/** Stage everything for the user's own commit; runner records and the code map are ignored by `.smsai/.gitignore`. */
export function commitAll(fx: Fx, message: string): void {
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-q", "-m", message);
}
