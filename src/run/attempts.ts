// The run's own ledger of attempts: `<run folder>/attempts.json`. It holds what a handoff is checked
// against (attempt ids, pinned input hashes) and what the runner registered (documents a stage made, the
// owners a failed verdict sent work back to). Not the file-hash ledger of changed files, which is another package's.
import { join } from "node:path";
import { readJson, writeJsonAtomic } from "../core/json-file.ts";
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
