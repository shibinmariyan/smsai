// The run's own ledger of attempts: `<run folder>/attempts.json`. It holds what a handoff is checked
// against (attempt ids, pinned input hashes) and what the runner registered (documents a stage made, the
// owners a failed verdict sent work back to). Not the file-hash ledger of changed files, which is another package's.
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
import type { RunVersions } from "../upgrade/check.ts";
import type { PlanProfile } from "./profile.ts";

export interface PinnedInput {
  /** The contract's input entry, e.g. "lld|request". */
  name: string;
  /** Which alternative was found, e.g. "lld". */
  kind: string;
  /** Project-relative path for documents and facts; `request:<task>` and `plan:<task>` for the user's sources. */
  ref: string;
  /** SHA-256 (hex); the body hash for documents with front matter. */
  sha256: string;
}

export interface Attempt {
  id: string;
  item: number;
  stage: string;
  agent: string;
  issued: string;
  /** open: waiting for its handoff; used: its handoff was accepted; superseded: a newer attempt of the same stage exists. */
  status: "open" | "used" | "superseded";
  inputs: PinnedInput[];
  /** Run-folder-relative path of the accepted control record. */
  handoff?: string;
  /** Injection flags already written to the log for this attempt. */
  flags_logged?: boolean;
  /** Implementation attempt for one task row of the tracker (number of the row); absent for a whole-stage attempt. */
  task_row?: number;
  /** Document ids the runner reserved at stage start, by produced kind (one document per attempt: IMPL, SEC, QA). */
  ids?: Record<string, string>;
}

export interface ProducedDoc {
  kind: string;
  path: string;
  sha256: string;
  stage: string;
  attempt: string;
}

export interface Route {
  review: string;
  cycle: number;
  finding: string;
  owner: string;
  /** The stage sent back. */
  stage: string;
}

/** The tree a QA pass cleared (plan section 3, QA clearance). Bound to one staged tree hash; a change voids it. */
export interface Clearance {
  tree_hash: string;
  /** Runner-generated paths left out of the hash. */
  exclusions: string[];
  files: number;
  /** The QA attempt whose pass this is. */
  attempt: string;
  at: string;
  voided?: { at: string; reason: string };
  /** Set once the runner's commit exists. */
  commit?: { sha: string; at: string; branch: string };
  /** "runner-gates": the trivial tier's record (plan section 3, trivial tier): no review ran, so this is never a QA clearance. Absent means a QA clearance. */
  kind?: "runner-gates";
  /** Trivial tier: the gates that passed, and kinds with no confirmed command (shown in the report, never as passed). */
  gates?: { passed: string[]; absent: string[]; check_runs: string[] };
}

/** The task branch of a run (plan section 6, "Branches and pull requests"). */
export interface RunBranch {
  name: string;
  base: string;
  base_sha: string;
  /** False when the run started with HEAD already on the branch (resume). */
  created: boolean;
}

export interface RunLedger {
  schema: 1;
  run: string;
  task: string;
  tier: string;
  plan_hash: string;
  profile: PlanProfile;
  /** Optional stages left out because their "runs when" condition does not hold. */
  omitted: Array<{ stage: string; reason: string }>;
  created: string;
  attempts: Attempt[];
  produced: ProducedDoc[];
  routes: Route[];
  /** The tree the Security Reviewer's latest pass covered. */
  security_tree?: { tree_hash: string; attempt: string; at: string };
  clearance?: Clearance;
  /** User skills as checked at run start (plan section 5, "Changes"): `changed` and `missing` ones are not loaded and the report says so. */
  user_skills?: Array<{ name: string; status: "ok" | "changed" | "missing" | "incompatible"; roles: string[]; requires?: string }>;
  /** Items whose `requires_smsai` excludes the installed SMSAI, named in the final report (R10). Skills are in `user_skills`. */
  incompatible?: Array<{ kind: "skill" | "rule" | "policy"; name: string; file: string; requires: string }>;
  /** The SMSAI version and file schemas the run started with (plan section 7, "Runs in progress"; R10). Absent in runs from before it existed. */
  started_with?: RunVersions;
  /** Set when a later patch or minor SMSAI migrated the run's files: the version and schemas it now stands on. */
  migrated_to?: RunVersions;
  /** R5: where handoffs and their changed docs or fixtures held personal data (file, line, kind; never the value). A warning only. */
  personal_data?: Array<{ stage: string; attempt: string; file: string; line: number; kind: string }>;
  /** The branch the runner created or found at run start. */
  branch?: RunBranch;
  /** R49: the run stopped because a change needed stages the plan lacks; nothing continues until the user re-plans. */
  stopped?: { at: string; stage: string; missing: string[]; reasons: string[] };
  /** Re-plans applied after R49 stops, oldest first (`smsai run replan`); `plan_hash` and `tier` above are those of the latest. */
  replans?: Array<{ at: string; plan_hash: string; from_tier: string; tier: string; stopped_at: string; added: string[]; reopened: string[] }>;
}

export const ledgerPath = (runDir: string): string => join(runDir, "attempts.json");

export function loadLedger(runDir: string): RunLedger {
  const p = ledgerPath(runDir);
  const v = readJson(p) as RunLedger;
  if (!v || v.schema !== 1 || !Array.isArray(v.attempts) || !Array.isArray(v.produced) || typeof v.run !== "string") {
    throw new Error(`${p}: not a schema 1 attempt ledger`);
  }
  return v;
}

export function saveLedger(runDir: string, ledger: RunLedger): void {
  writeJsonAtomic(ledgerPath(runDir), ledger);
}
