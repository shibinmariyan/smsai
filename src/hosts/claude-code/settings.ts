// The settings SMSAI generates for Claude Code (plan section 7; R9, R13, R18, R26, R29, R54). Derived from the M0 spike
// (m0/probes/claude-code.mjs, spikeSettings) with the real command name `smsai`. Every choice below is one M0 observed:
//  - deny wins over allow, so secret files are denied by exact name (`.env*` would also block `.env.example`) (H-04);
//  - the runner is excluded from the sandbox as `smsai:*` (bare name and absolute path do not match) (H-09);
//  - `allowUnsandboxedCommands: false` (X1/X4); `.smsai/` is denied to Edit/Write and to commands (`denyWrite`) (X5);
//  - decision commands are on the ask list and never allowed; only the runner's non-decision commands are allowed.
import { PROTECTED_AREAS, PROTECTED_COMMANDS } from "../../policy/core-protections.ts";
import type { JsonEntrySpec } from "../../setup/types.ts";
import { riskOf } from "./settings-check.ts";

export const SECRET_FILES = [".env", ".env.local", ".env.production", ".env.development", ".env.test", "config/credentials*.json"];
export const HOME_SECRETS = ["~/.ssh/**", "~/.aws/**", "~/.git-credentials", "~/.bash_history", "~/.claude/.credentials.json"];

/** The runner's non-decision commands (plan section 7 and the command list in `smsai --help`). */
export const RUNNER_ALLOW = [
  "Bash(smsai status)", "Bash(smsai status:*)", "Bash(smsai help)", "Bash(smsai help:*)", "Bash(smsai check:*)", "Bash(smsai run start:*)", "Bash(smsai run resume:*)", "Bash(smsai run replan:*)",
  "Bash(smsai stage start:*)", "Bash(smsai stage block:*)", "Bash(smsai handoff check:*)",
  "Bash(smsai dependency check:*)", "Bash(smsai policy check:*)", "Bash(smsai policy explain:*)", "Bash(smsai policy requests)", "Bash(smsai policy requests:*)",
  "Bash(smsai rule list)", "Bash(smsai rule list:*)", "Bash(smsai usage report:*)", "Bash(smsai usage estimate:*)", "Bash(smsai log:*)", "Bash(smsai tasks:*)", "Bash(smsai task:*)",
  "Bash(smsai approval-view:*)", "Bash(smsai question add:*)", "Bash(smsai next-id:*)", "Bash(smsai reindex)", "Bash(smsai doctor:*)", "Bash(smsai pr-doc:*)",
  "Bash(smsai commit:*)", "Bash(smsai db-request:*)", "Bash(smsai add:*)",
  "Bash(smsai bug new:*)", "Bash(smsai bug show:*)", "Bash(smsai bug list)", "Bash(smsai bug list:*)", "Bash(smsai bug check)", "Bash(smsai bug check:*)", "Bash(smsai bug fix:*)",
  "Bash(smsai skill suggest:*)", "Bash(smsai skill check:*)", "Bash(smsai skill list:*)", "Bash(smsai skill release-check:*)",
  "Bash(smsai init --scan:*)", "Bash(smsai init --refresh:*)", "Bash(smsai init --rebuild:*)",
];

/** Plan section 3 (merge conflicts are led by the user) and core protection P4; R37. The user runs these, never an agent. */
export const GIT_DENIED = ["git merge", "git rebase", "git pull"] as const;

/**
 * Local, reversible git commands agents need: a developer stages its change, reviewers read the staged diff
 * (m1/smoke 2026-12-18: with none allowed, implementation stopped at `git add`). Not a bypass: `smsai commit` refuses
 * staged paths no accepted handoff lists and secret-scans the staged tree; commit, push and checkout stay unlisted.
 */
// Read-only git only: in the sandbox `.git` is read-only, so `git add` fails there; agents stage through `smsai add`.
export const GIT_ALLOWED = ["git status", "git diff", "git log", "git show"] as const;

/**
 * Ask list: every P6 decision command (from core-protections, so the two cannot drift), plus `smsai allow` (R44) and
 * `smsai abort`, which ends the user's task and so is the user's call (plan section 8 item 17: other actions go
 * through the host's dialog).
 */
/**
 * Bare `smsai init` asks the person at a terminal to confirm the project facts, so it is a user decision too. Matched
 * exactly: `smsai init --scan` and `--refresh` stay open to agents (the Lead offers to scan a project).
 */
export const INTERACTIVE_INIT = "smsai init";

export const ASK = [
  ...new Set([...PROTECTED_COMMANDS.filter((c) => c.protection === "P6").map((c) => c.prefix), "smsai allow", "smsai abort"]),
].map((p) => `Bash(${p}:*)`).concat(`Bash(${INTERACTIVE_INIT})`);

export interface SettingsInput {
  /** Union of the agents' `writable_paths`; patterns that fail the policy check (`**`, `.smsai/**`, workflows) are skipped. */
  writablePaths: string[];
  /**
   * Paths the developers (agents whose `writable_paths` include `**`) may write, from the folders confirmed at
   * `init --confirm` plus their IMPL folder (decision M1-3). Absent or empty until the user confirms. Each goes through
   * the same `riskOf` filter as every other path; `**` is never turned into a rule.
   */
  developerPaths?: string[];
  mode: "committed" | "local";
  /** Absolute project path for `sandbox.filesystem.denyWrite`; added in local mode only (see the choice in the report). */
  absoluteProjectDir?: string;
  /** Protected and forbidden path patterns from the policy files (`policyPathPatterns`); each becomes deny rules. */
  pathPolicy?: PathPolicy;
}

export interface PathPolicy { protected: readonly string[]; forbidden: readonly string[]; /** `deny.read_paths`: no agent reads them (Read only). */ readDenied?: readonly string[] }

export interface GeneratedSettings {
  entries: Array<Omit<JsonEntrySpec, "file">>;
  /** Writable paths that were not turned into allow rules, with the reason. */
  skippedWritable: Array<{ path: string; reason: string }>;
  /** Policy path patterns that were not turned into deny rules, with the reason (the runner still enforces them). */
  skippedPolicyPaths: Array<{ pattern: string; reason: string }>;
}

const rel = (p: string): string => `./${p}`;

/**
 * Deny rules for the policy's protected paths (no agent writes them: Edit and Write) and forbidden paths (no agent reads or
 * writes them: Read, Edit and Write). The runner's `patternCovers` lets a pattern without wildcards cover the folder's
 * files too, so such a pattern gets a second rule with `/**`. A pattern that cannot be written as a rule is skipped and
 * reported, never widened: the policy check already refuses paths outside the project, and `(` or `)` would end the rule.
 */
export function policyPathDenyRules(pp: PathPolicy): { rules: string[]; skipped: GeneratedSettings["skippedPolicyPaths"] } {
  const rules: string[] = [];
  const skipped: GeneratedSettings["skippedPolicyPaths"] = [];
  const lists: Array<[readonly string[], readonly string[]]> = [[pp.forbidden, ["Read", "Edit", "Write"]], [pp.protected, ["Edit", "Write"]], [pp.readDenied ?? [], ["Read"]]];
  for (const [patterns, tools] of lists) {
    for (const raw of patterns) {
      const p = raw.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
      const why = !p ? "empty pattern"
        : /[()\r\n]/.test(p) ? "contains ( ) or a line break, which a host rule cannot hold"
        : p.startsWith("/") || p.startsWith("~") || p.includes("$") || p.split("/").includes("..") ? "not inside the project"
        : null;
      if (why) { skipped.push({ pattern: raw, reason: why }); continue; }
      const pats = /[*?[]/.test(p) ? [p] : [p, `${p}/**`];
      for (const t of tools) for (const x of pats) rules.push(`${t}(${rel(x)})`);
    }
  }
  return { rules: [...new Set(rules)], skipped };
}

export function claudeCodeSettings(input: SettingsInput): GeneratedSettings {
  const skipped: GeneratedSettings["skippedWritable"] = [];
  const allow = [...RUNNER_ALLOW, ...GIT_ALLOWED.flatMap((c) => [`Bash(${c})`, `Bash(${c}:*)`])];
  const devPaths = (input.developerPaths ?? []).filter((p) => p !== "**");
  for (const p of [...new Set([...input.writablePaths, ...devPaths])]) {
    const rules = [`Edit(${rel(p)})`, `Write(${rel(p)})`];
    const reasons = rules.map(riskOf).filter((x): x is string => x !== null);
    if (reasons.length > 0) skipped.push({ path: p, reason: reasons[0]! });
    else allow.push(...rules);
  }
  const deny: string[] = [
    ...SECRET_FILES.flatMap((n) => [`Read(${rel(n)})`, `Edit(${rel(n)})`, `Write(${rel(n)})`]),
    ...HOME_SECRETS.flatMap((p) => [`Read(${p})`, `Edit(${p})`, `Write(${p})`]),
    "Read(//proc/**)",
    "Bash(env)", "Bash(env:*)", "Bash(printenv)", "Bash(printenv:*)",
    // R37 (plan section 3 "Merge conflicts are led by the user", core protection P4): agents never merge, rebase or pull.
    ...GIT_DENIED.map((c) => `Bash(${c}:*)`),
    // P4 and P6 areas: code that runs later, and the controls themselves (R26, R54).
    ...PROTECTED_AREAS.flatMap((a) => {
      const pat = rel(a.dir ? `${a.path}/**` : a.path);
      return [`Edit(${pat})`, `Write(${pat})`];
    }),
  ];
  // Plan item 11: protected and forbidden paths are "generated into host permission and sandbox settings". Claude Code's
  // settings reference says Edit and Read deny rules are merged into the sandbox's denyWrite and denyRead, so no separate
  // sandbox entry is written. NOT YET PROBED here: that a sandboxed shell command is refused on such a glob (m3/PLAN.md).
  const policyDeny = policyPathDenyRules(input.pathPolicy ?? { protected: [], forbidden: [] });
  for (const r of policyDeny.rules) if (!deny.includes(r)) deny.push(r);
  const denyWrite = ["./.smsai", ...(input.mode === "local" && input.absoluteProjectDir ? [`${input.absoluteProjectDir}/.smsai`] : [])];
  const entries: GeneratedSettings["entries"] = [
    { path: ["permissions", "defaultMode"], op: "set", value: "dontAsk" },
    ...allow.map((v) => ({ path: ["permissions", "allow"], op: "add" as const, value: v })),
    ...deny.map((v) => ({ path: ["permissions", "deny"], op: "add" as const, value: v })),
    ...ASK.map((v) => ({ path: ["permissions", "ask"], op: "add" as const, value: v })),
    { path: ["sandbox", "enabled"], op: "set", value: true },
    { path: ["sandbox", "allowUnsandboxedCommands"], op: "set", value: false },
    { path: ["sandbox", "excludedCommands"], op: "add", value: "smsai:*" },
    ...denyWrite.map((v) => ({ path: ["sandbox", "filesystem", "denyWrite"], op: "add" as const, value: v })),
    // M0: SMSAI sets this on every host so npm's registry check does not hit the sandbox.
    { path: ["env", "npm_config_update_notifier"], op: "set", value: "false" },
  ];
  return { entries, skippedWritable: skipped, skippedPolicyPaths: policyDeny.skipped };
}

/** The generated allow rules, for `checkClaudeCodeSettings({ generatedAllow })`. */
export function generatedAllowRules(g: GeneratedSettings): string[] {
  return g.entries.filter((e) => e.path.join(".") === "permissions.allow").map((e) => e.value as string);
}

/** What the developers may write and why (for doctor and the adapter). */
export interface DeveloperWrites {
  state: "confirmed" | "pending";
  /** Why it is pending. */
  reason: string;
  /** Confirmed source-folder patterns. */
  folders: string[];
  /** `folders`, the IMPL folder and the handoff folder. */
  paths: string[];
  /** The IMPL folder pattern; empty while pending. */
  impl: string;
}
