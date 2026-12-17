// `smsai abort --discard` (plan section 9 item 7, "Abandoned runs"): restore only the files the run's ledger lists, from the
// base commit, and nothing else. The ledger's files are the changed paths of the run's accepted handoffs.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { git, GitError } from "../git/git.ts";
import type { RunLedger } from "./attempts.ts";
import { safeRelative } from "./inputs.ts";

/** Every project file a run's accepted handoffs list as changed (never the runner's or git's own folders). */
export function ledgerFiles(runDir: string, ledger: RunLedger): string[] {
  const out = new Set<string>();
  for (const a of ledger.attempts) {
    if (!a.handoff) continue;
    try {
      const rec = JSON.parse(readFileSync(join(runDir, a.handoff), "utf8")) as { changed_paths?: unknown };
      if (!Array.isArray(rec.changed_paths)) continue;
      for (const p of rec.changed_paths) {
        const s = typeof p === "string" ? safeRelative(p) : null;
        if (s && !/^(\.smsai|\.git)(\/|$)/.test(s)) out.add(s);
      }
    } catch { /* an unreadable handoff lists nothing */ }
  }
  return [...out].sort();
}

export interface DiscardResult { restored: string[]; removed: string[]; failed: Array<{ path: string; reason: string }> }

/** Put each file back as it was at `base`; a file the base does not have is removed. Other files are not touched. */
export function discardFiles(projectDir: string, base: string, files: readonly string[]): DiscardResult {
  const r: DiscardResult = { restored: [], removed: [], failed: [] };
  for (const f of files) {
    try {
      const inBase = (() => { try { git(projectDir, ["cat-file", "-e", `${base}:${f}`]); return true; } catch { return false; } })();
      if (inBase) {
        git(projectDir, ["restore", `--source=${base}`, "--staged", "--worktree", "--", f]);
        r.restored.push(f);
      } else {
        git(projectDir, ["rm", "--cached", "-q", "--ignore-unmatch", "--", f]);
        if (existsSync(join(projectDir, f))) rmSync(join(projectDir, f), { force: true });
        r.removed.push(f);
      }
    } catch (e) {
      r.failed.push({ path: f, reason: e instanceof GitError ? e.message.slice(0, 120) : String(e) });
    }
  }
  return r;
}
