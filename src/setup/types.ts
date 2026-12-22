// Host-neutral setup core: what a host adapter wants on disk (Desired), and what `generated.lock` records.
// Plan section 7 "Installation and project setup"; R23, R53, R54.

export type Mode = "committed" | "local";

/**
 * source: SMSAI's project config (`.smsai/*.json`, cards), created once, never regenerated; removed on uninstall if unedited.
 * config: `.smsai/smsai.json`, rewritten by setup from the file's own content plus the new mode and hosts.
 * generated: host files rebuilt from `.smsai/` by `sync`; hand edits are reported, never overwritten without consent.
 */
export type FileRole = "source" | "config" | "generated";

/** `machine`: the content holds machine tokens (`src/setup/machine.ts`); the file is never committed. */
export interface FileSpec { path: string; content: string; role: FileRole; machine?: true }

/** One entry SMSAI adds to a shared JSON file. `add`: an item in the array at `path`. `set`: the key at `path`. */
export interface JsonEntrySpec { file: string; path: string[]; op: "add" | "set"; value: unknown }

export type BlockStyle = "html" | "hash";
/** One marked block in a file that is not SMSAI's (a CLAUDE.md, or `.git/info/exclude`). */
export interface BlockSpec { file: string; id: string; content: string; style: BlockStyle }

export interface Desired { files: FileSpec[]; entries: JsonEntrySpec[]; blocks: BlockSpec[] }

/** For a machine file the hash is of the machine-neutral template. */
export interface LockFile { path: string; sha256: string; role: FileRole; machine?: true }
export interface LockEntry { file: string; path: string[]; op: "add" | "set"; value: unknown; createdDepth: number }
export interface LockJsonFile {
  file: string; created: boolean; indent: string; trailingNewline: boolean; createdPaths: string[][];
  /**
   * The user's own `permissions.allow` rules found in this file when SMSAI first wrote to it. The settings check
   * warns on these (plan section 8 item 17: the user's harmless rules from before) and stops on any other rule SMSAI
   * did not generate (hand-added). Kept across sync; absent in locks written before this field existed.
   */
  userAllow?: string[];
}
export interface LockBlock { file: string; id: string; style: BlockStyle; sha256: string; fileCreated: boolean; leadingNewline: boolean }

export interface GeneratedLock {
  schema: 1;
  mode: Mode;
  hosts: string[];
  files: LockFile[];
  entries: LockEntry[];
  jsonFiles: LockJsonFile[];
  blocks: LockBlock[];
  /** Folders SMSAI created, removed on uninstall when empty. Project-relative, or absolute outside the project. */
  dirs: string[];
  /**
   * Whether the user agreed to make the Lead the main session (`setup --consent-instructions`), so `sync` keeps it. Absent
   * in locks written before 2026-12-22: then an instruction block (Claude Code's CLAUDE.md block) stands for the consent.
   * A host whose consent is not a block (OpenCode's `default_agent`) depends on this field.
   */
  consent?: boolean;
}

export const LOCK_PATH = ".smsai/generated.lock";
/** Prefix for a path inside the repository's git folder (resolved at run time; worktrees keep it elsewhere). */
export const GIT_REF = "@git/";

export type Why = "new" | "missing" | "stale" | "edited" | "removed";
export interface Action {
  op: "create" | "update" | "remove" | "unchanged" | "skip";
  kind: "file" | "entry" | "block";
  target: string;
  why: Why;
  /** Short text diff, for the user's review before anything is written. */
  diff?: string;
}
export interface Conflict {
  /** stop: nothing is applied. note: reported, the item is left alone. */
  severity: "stop" | "note";
  rule: "taken" | "tracked" | "unreadable" | "value-conflict" | "edited" | "mode";
  target: string;
  message: string;
}
export interface Plan { actions: Action[]; conflicts: Conflict[] }

export class SetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SetupError";
  }
}
