// The Codex files SMSAI generates (M4 item 6). Every choice comes from an M0 row on Codex 0.175 (m0/FINDINGS.md):
//  - a permissions profile (`default_permissions`) extending `:workspace`: the project writable, the home and outside
//    not (H-07); P1 files unreadable by NAME, because a later "read" does not carve a file out of a glob (H-04, H-06);
//    `.smsai/`, `AGENTS.md` and the protected paths read-only (H-10p); `.git`, `.codex` and `.agents` are read-only by
//    default (H-10). Paths must be absolute (or `~/`): relative and `:project_roots/` entries had no effect, so the file
//    holds this machine's paths and is a machine file (decision C1);
//  - no network (the `:workspace` default, H-07); npm's update check off through `shell_environment_policy.set` (H-02);
//  - the runner as an MCP server Codex starts outside its sandbox, its tools approved (H-09m); a shell `smsai` command
//    can read but cannot write `.smsai/`, so every decision the runner records goes through the tool;
//  - roles as TOML (decision D6) with name, description, developer_instructions, model only: any unknown key drops the
//    role silently (H-14); a role's own profile is ignored (H-15), so every agent holds the session's profile;
//  - skills in `.agents/skills` (H-23, H-25); `AGENTS.md` does not import (H-22), so the Lead's card is written into it;
//  - no execpolicy rules: they load from `$CODEX_HOME/rules` for every project (H-02), and what SMSAI would forbid (git
//    history changes, pushes, installs) already fails in the sandbox (read-only `.git`, no network);
//  - top-level keys before any table (H-27 note).
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { isSandboxPlaceholder, PROTECTED_AREAS } from "../../policy/core-protections.ts";
import { HOME_SECRETS, SECRET_FILES, type PathPolicy } from "../claude-code/settings.ts";
import { MACHINE_TOKENS } from "../../setup/machine.ts";

export const CODEX_CONFIG = ".codex/config.toml";
export const ROLES_DIR = ".codex/agents";
export const CODEX_SKILLS_DIR = ".agents/skills";
export const PROFILE = "smsai";
export const MCP_SERVER = "smsai";
export const ROLE_PREFIX = "smsai-";

const q = (s: string): string => JSON.stringify(s); // a JSON string is a valid TOML basic string
const P = MACHINE_TOKENS.project;
const rel = (p: string): string => p.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
const inProject = (p: string): boolean => p !== "" && !p.startsWith("/") && !p.startsWith("~") && !p.split("/").includes("..");

/** Whether a path exists on this machine: `rel` is project-relative, or `~/...` for the home. */
export type Exists = (rel: string) => boolean;

/** Codex's login file: `$CODEX_HOME/auth.json`, or `~/.codex/auth.json`. */
export function codexAuthPath(env: NodeJS.ProcessEnv = process.env): string {
  return env["CODEX_HOME"] ? join(resolve(env["CODEX_HOME"]), "auth.json") : "~/.codex/auth.json";
}

/** `Exists` on this machine for a project folder. */
export function existsOn(projectDir: string, home: string = homedir()): Exists {
  // An empty file Codex left as a mount point is not the path: counting it would move the profile below it (`.github`
  // becomes `.github/workflows` under a file) and make every later render differ from the written config.
  return (r) => (r === "~" || r.startsWith("~/") ? existsSync(r === "~" ? home : join(home, r.slice(2))) : existsSync(join(projectDir, r)) && !isSandboxPlaceholder(projectDir, r));
}

const parentOf = (p: string): string => p.split("/").slice(0, -1).join("/");
/** The first missing folder on the way to `p`, or `p` itself when its parent exists. */
function firstMissing(p: string, exists: Exists): string {
  const parts = p.split("/");
  const stop = p.startsWith("~/") ? 2 : 1;
  for (let i = stop; i < parts.length; i++) {
    const anc = parts.slice(0, i).join("/");
    if (!exists(anc)) return anc;
  }
  return p;
}

/**
 * Profile entries: path -> "none" | "read". Codex's sandbox fails to start when an entry's parent folder is missing
 * (bwrap cannot mount it; seen 2026-12-22 with `.github/workflows` and no `.github`). So a "none" entry under a missing
 * folder is left out (no secret can be there yet), and a "read" entry is moved up to the first missing folder, which
 * keeps the agent from creating the protected path. The doctor compares with a fresh render, so a folder that appears
 * later asks for `smsai sync`. Only a `*` in the last segment is kept (a `.env*` entry works, H-04); other globs are
 * left to the runner's checks.
 */
export function profileEntries(pp: PathPolicy, exists: Exists = () => true, codexAuth = "~/.codex/auth.json"): Array<[string, "none" | "read"]> {
  const out = new Map<string, "none" | "read">();
  const simple = (p: string): boolean => !/[?[\]{}]/.test(p) && !parentOf(p).includes("*");
  // A "none" entry for a path that does not exist is left out: Codex's sandbox creates an empty placeholder to mount
  // over it, in the project or the home (smoke 2026-12-22-codex-js-211818: five empty `.env*` files appeared in the
  // project and the run start refused the dirty tree). A secret file created later makes this config differ from a
  // fresh render, so `doctor` and the run start stop (config-changed) until `smsai sync` adds the entry.
  // A name pattern (`credentials*.json`) needs only its folder.
  const none = (p: string): void => {
    if (!simple(p)) return;
    if (basename(p).includes("*") ? parentOf(p) !== "" && !exists(parentOf(p)) : !exists(p)) return;
    out.set(p, "none");
  };
  for (const h of HOME_SECRETS) none(h.replace(/\/\*\*$/, ""));
  // Codex's own login: its folder always exists when Codex runs, so the entry is written unconditionally (a folder
  // that appears on first use must not make the file out of date).
  out.set(codexAuth, "none");
  for (const f of SECRET_FILES) none(f);
  for (const p of (pp.readDenied ?? []).map(rel).filter(inProject)) none(p.replace(/\/\*\*$/, ""));
  const ro = [".smsai", "AGENTS.md", ...PROTECTED_AREAS.map((a) => a.path), ...[...pp.protected, ...pp.forbidden].map(rel).filter(inProject).map((p) => p.replace(/\/\*\*$/, ""))];
  for (const p of ro) {
    if (!simple(p) || p.includes("*")) continue;
    const at = firstMissing(p, exists);
    // A "read" entry under a "none" one crashed the sandbox (M0 hand test, "write" case); keep the two sets apart.
    if (![...out.keys()].some((k) => out.get(k) === "none" && (at === k || at.startsWith(`${k}/`)))) out.set(at, "read");
  }
  return [...out].map(([p, a]) => [p.startsWith("~/") || p.startsWith("/") ? p : `${P}/${p}`, a]);
}

/** AGENTS.md budget written to Codex's project config: room for the Lead's card and the project's own instructions. */
export const CODEX_PROJECT_DOC_MAX_BYTES = 65536;

export function codexConfigToml(o: { pathPolicy: PathPolicy; exists?: Exists; codexAuth?: string }): string {
  const lines = [
    "# Generated by smsai for this machine: `smsai sync` rewrites it. Never committed (it holds absolute paths).",
    'approval_policy = "never"',
    `default_permissions = ${q(PROFILE)}`,
    'web_search = "disabled"',
    // Codex reads at most 32 KiB of AGENTS.md by default and silently drops the rest; the Lead's card alone is larger
    // (smoke 2026-12-23: "Loaded only 32768 of 36681 bytes" in every Codex run). An accepted key (M0 offline probe).
    `project_doc_max_bytes = ${CODEX_PROJECT_DOC_MAX_BYTES}`,
    "",
    "[shell_environment_policy]",
    'inherit = "core"',
    'set = { npm_config_update_notifier = "false", npm_config_fund = "false", npm_config_audit = "false" }',
    "",
    `[mcp_servers.${MCP_SERVER}]`,
    `command = ${q(MACHINE_TOKENS.node)}`,
    `args = [${q(MACHINE_TOKENS.cli)}, "mcp", "--project", ${q(P)}]`,
    'default_tools_approval_mode = "approve"',
    "",
    `[permissions.${PROFILE}]`,
    'extends = ":workspace"',
    "",
    `[permissions.${PROFILE}.filesystem]`,
    ...profileEntries(o.pathPolicy, o.exists, o.codexAuth ?? codexAuthPath()).map(([p, a]) => `${q(p)} = ${q(a)}`),
  ];
  return lines.join("\n") + "\n";
}

/** What every SMSAI agent on Codex is told about the runner, before its card. */
export const RUNNER_NOTE = [
  "On Codex, run every `smsai` command through the `smsai` MCP tool: pass the words after `smsai` as `args`",
  '(for example {"args": ["status"]}). The shell runs in a sandbox that cannot write `.smsai/`, so `smsai` typed in the',
  "shell only reads. Commands that record the user's decisions (approve, skip, accept, allow, abort, init --confirm and the like) are the user's own: the tool refuses them, and you ask the user to run them.",
].join(" ");

export function roleToml(o: { id: string; name: string; description: string; body: string; model?: string }): string {
  return [
    `# Generated by smsai, do not edit; source: .smsai/agents/${o.id}.md`,
    `name = ${q(`${ROLE_PREFIX}${o.id}`)}`,
    `description = ${q(o.description)}`,
    ...(o.model ? [`model = ${q(o.model)}`] : []),
    `developer_instructions = ${q(`${RUNNER_NOTE}\n\n${o.body.replace(/\n*$/, "\n")}`)}`,
  ].join("\n") + "\n";
}
