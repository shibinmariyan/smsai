// The QA clearance (plan section 3, QA clearance; R1, R35): one exact staged tree, named by the tree hash. The runner
// computes the hash itself when it accepts the Security Reviewer's and the QA Engineer's passes; an agent never names it.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_DOCS_DIR, loadSmsaiConfig } from "../config/index.ts";
import { excluder, stagedTreeHash } from "../gates/tree-hash.ts";
import { stagedFiles, statusPorcelain } from "../git/git.ts";
import type { RunState } from "../core/tracker.ts";
import type { Clearance, RunLedger } from "./attempts.ts";

/** The project's docs folder and mode, from `.smsai/smsai.json` (defaults when it is missing or unreadable). */
export function projectLayout(projectDir: string): { docs: string; mode: "committed" | "local" } {
  const f = join(projectDir, ".smsai", "smsai.json");
  if (existsSync(f)) {
    try {
      const c = loadSmsaiConfig(f);
      return { docs: c.docs, mode: c.mode };
    } catch {
      /* fall through to the defaults */
    }
  }
  return { docs: DEFAULT_DOCS_DIR, mode: "committed" };
}

/**
 * Files the runner generates after review, which stay out of the hash (plan section 3, "What is cleared"): the document
 * indexes, the SEC and QA reports, and the bug files (whose statuses the runner moves after the tree was staged: `verified` at
 * the clearance, `fixed` at the commit; `reconcileBugs` checks them against the runner's record instead). The tracker lives in `.smsai/`, which is never committed.
 */
export function clearanceExclusions(docs: string): string[] {
  // Handoff records and bodies are the runner's working files, never product: staged or not, they are not part of the
  // reviewed tree (m1/smoke 2026-12-20: a staged QA handoff changed the tree at every edit, so QA's evidence was always stale).
  return [`${docs}*/index.md`, `${docs}security/SEC-*.md`, `${docs}qa/QA-*.md`, `${docs}bugs/BUG-*.md`, `${docs}handoffs/**`];
}

export type TreeState = { ok: true; hash: string; files: number } | { ok: false; kind: "nothing" | "unstaged" | "error"; reason: string };

/** The staged tree, if it can be cleared: something is staged and no tracked file differs between the index and the work tree. */
export function currentTree(projectDir: string, exclusions: readonly string[]): TreeState {
  try {
    if (stagedFiles(projectDir).length === 0) return { ok: false, kind: "nothing", reason: "nothing is staged" };
    const skip = excluder(exclusions);
    const unstaged = statusPorcelain(projectDir).filter((e) => !e.untracked && e.worktree !== " " && !e.path.startsWith(".smsai/") && !skip(e.path));
    if (unstaged.length > 0) return { ok: false, kind: "unstaged", reason: `${unstaged.length} tracked file(s) changed but not staged, first ${unstaged[0]!.path}` };
    const t = stagedTreeHash(projectDir, exclusions);
    return { ok: true, hash: t.hash, files: t.files };
  } catch (e) {
    return { ok: false, kind: "error", reason: `the staged tree cannot be read: ${(e as Error).message.split("\n")[0]}` };
  }
}

/**
 * Can a QA pass be accepted as a clearance now? The staged tree must be hashable and, when the run has a security review,
 * the same tree that review passed on.
 */
export function clearanceFor(projectDir: string, ledger: RunLedger, state: RunState, attempt: string, at: Date): { ok: true; clearance: Clearance } | { ok: false; reason: string } {
  const exclusions = clearanceExclusions(projectLayout(projectDir).docs);
  const tree = currentTree(projectDir, exclusions);
  if (!tree.ok) return { ok: false, reason: tree.reason };
  if (state.items.some((i) => i.name === "security-review") && ledger.security_tree?.tree_hash !== tree.hash) {
    return { ok: false, reason: "the staged tree is not the tree the Security Reviewer passed on" };
  }
  return { ok: true, clearance: { tree_hash: tree.hash, exclusions, files: tree.files, attempt, at: at.toISOString() } };
}
