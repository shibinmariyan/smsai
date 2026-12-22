// What a new check record is stamped with (R61; plan section 8 item 20): the open attempt of the run folder it is
// written to, and the staged tree it ran on. Read-only; a run with no open attempt (the Lead's own run) stamps nothing.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { loadRunState } from "../core/tracker.ts";
import { loadLedger } from "../run/attempts.ts";
import { clearanceExclusions, currentTree, projectLayout } from "../run/clearance.ts";
import type { CheckOrigin } from "./check.ts";

/** The attempt that is open now: the latest open attempt of the run (a new attempt supersedes older ones). */
export function openOrigin(runDir: string): CheckOrigin | undefined {
  try {
    if (!existsSync(join(runDir, "attempts.json")) || !existsSync(join(runDir, "state.json"))) return undefined;
    const ledger = loadLedger(runDir);
    const open = [...ledger.attempts].reverse().find((a) => a.status === "open");
    if (!open) return undefined;
    const row = loadRunState(runDir).items.find((i) => i.n === open.item);
    return { attempt: open.id, stage: open.stage, stageKind: row?.kind ?? "stage", agent: open.agent };
  } catch {
    return undefined; // an unreadable ledger stamps nothing; the runner's own check reports the damage
  }
}

/** The staged tree hash when it can be hashed (something staged, nothing tracked left unstaged); else undefined. Needs a git repository. */
export function stagedTreeFor(projectDir: string): string | undefined {
  try {
    const t = currentTree(projectDir, clearanceExclusions(projectLayout(projectDir).docs));
    return t.ok ? t.hash : undefined;
  } catch {
    return undefined;
  }
}

export function stampFor(projectDir: string, runDir: string): { origin?: CheckOrigin; treeHash?: string } {
  const origin = openOrigin(runDir);
  // A check may run in a sub-folder of the project (facts `cwd`); the tree is the whole project's, found from the run folder.
  const root = resolve(runDir, "..", "..", "..");
  const treeHash = stagedTreeFor(existsSync(join(root, ".smsai")) ? root : projectDir);
  return { ...(origin ? { origin } : {}), ...(treeHash ? { treeHash } : {}) };
}
