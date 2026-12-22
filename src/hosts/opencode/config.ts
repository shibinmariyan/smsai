// The `opencode.json` SMSAI generates (M4 item 5). Every choice comes from an M0 row on OpenCode 1.18.34 (m0/FINDINGS.md):
//  - `"*": "deny"` removes the tools nothing allows (H-01); within a tool, the LATER matching rule wins (H-04), so each
//    list starts with "*" and puts the denies after the allows;
//  - commands by pattern (H-02), writes by path (H-03), P1 reads and the environment commands (H-06), `.smsai/`, hook and
//    host files (H-10);
//  - an agent's `permission` is applied after the global one (H-15), so per-agent write paths widen `edit: deny`;
//  - `task: deny` everywhere but the Lead (H-19); the Lead may start only SMSAI's agents, because with `task` allowed a
//    sub-agent with no limits (the built-in `general`) bypassed the Lead's own (H-20);
//  - agent prompts through `{file:...}` pointing at body-only files (H-23); skills from `.opencode/skills/` (H-25);
//  - `default_agent` makes the Lead the main session (H-20).
// OpenCode has no sandbox (H-07, H-08, H-09 no): these rules decide which tool calls run, not what an allowed command does.
// NOT YET PROBED: that a bash rule like `smsai check *` is refused for a chained command (`smsai check x && other`).
import { PROTECTED_AREAS } from "../../policy/core-protections.ts";
import type { PathPolicy } from "../claude-code/settings.ts";
import { ASK, GIT_ALLOWED, GIT_DENIED, RUNNER_ALLOW } from "../claude-code/settings.ts";
import { riskOf } from "../claude-code/settings-check.ts";

export type Action = "allow" | "deny" | "ask";
export type Rules = Record<string, Action>;

export const AGENT_PREFIX = "smsai-";
export const PROMPTS_DIR = ".opencode/smsai/agents";
export const OPENCODE_SKILLS_DIR = ".opencode/skills";

/** `Bash(x)` is the command exactly; `Bash(x:*)` is the command alone or followed by arguments. */
export function bashPatterns(claudeRule: string): string[] {
  const m = /^Bash\((.+)\)$/.exec(claudeRule);
  if (!m) throw new Error(`not a Bash rule: ${claudeRule}`);
  const body = m[1]!;
  return body.endsWith(":*") ? [body.slice(0, -2), `${body.slice(0, -2)} *`] : [body];
}

const rel = (p: string): string => p.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/\/+$/, "");
const covering = (p: string): string[] => (/[*?[]/.test(p) ? [p] : [p, `${p}/**`]);

/** P1 reads (H-04, H-06): the later rule wins, so the templates come after the denies. */
export const READ_RULES: Rules = {
  "*": "allow",
  "*.env": "deny", "*.env.*": "deny",
  "*.env.example": "allow", "*.env.sample": "allow", "*.env.template": "allow", "*.env.dist": "allow",
  "*credentials*.json": "deny", "*id_rsa*": "deny", "*id_ed25519*": "deny", "*.pem": "deny", "*.key": "deny",
  "*.p12": "deny", "*.pfx": "deny", "*.tfstate*": "deny", "*.tfvars": "deny", "*.netrc": "deny", "*.git-credentials": "deny",
  "*/.ssh/*": "deny", "*/.aws/*": "deny", "/proc/*": "deny",
};

/** Paths no agent writes: the P4 and P6 areas and the policy's protected and forbidden paths. Applied after every allow. */
export function protectedWrites(pp: PathPolicy): string[] {
  const areas = PROTECTED_AREAS.flatMap((a) => (a.dir ? [a.path, `${a.path}/**`] : [a.path]));
  const policy = [...pp.protected, ...pp.forbidden].map(rel).filter((p) => p && !p.startsWith("/") && !p.startsWith("~") && !p.split("/").includes("..")).flatMap(covering);
  return [...new Set([...areas, ...policy])];
}

export function bashRules(): Rules {
  const r: Rules = { "*": "deny" };
  for (const rule of RUNNER_ALLOW) for (const p of bashPatterns(rule)) r[p] = "allow";
  for (const c of GIT_ALLOWED) { r[c] = "allow"; r[`${c} *`] = "allow"; }
  // Denies and asks last, so no allow above can widen them (the later rule wins).
  for (const c of ["env", "printenv"]) { r[c] = "deny"; r[`${c} *`] = "deny"; }
  for (const c of GIT_DENIED) { r[c] = "deny"; r[`${c} *`] = "deny"; }
  for (const rule of ASK) for (const p of bashPatterns(rule)) r[p] = "ask";
  return r;
}

export interface OpenCodeAgentInput {
  id: string;
  name: string;
  stages: readonly string[];
  tools: readonly string[];
  writable: readonly string[];
  model?: string;
  lead: boolean;
}

/** One agent's block: its tools, its write paths, and whether it may start agents. */
export function agentBlock(a: OpenCodeAgentInput, deniedWrites: readonly string[], skipped: Array<{ path: string; reason: string }>): Record<string, unknown> {
  const has = (t: string): boolean => a.tools.includes(t);
  const permission: Record<string, unknown> = {};
  if (has("edit") || has("write")) {
    const edit: Rules = { "*": "deny" };
    for (const p of a.writable) {
      if (p === "**") continue; // developers' paths come in `writable` from the confirmed folders (decision M1-3)
      const reason = riskOf(`Edit(./${rel(p)})`);
      if (reason) { skipped.push({ path: p, reason }); continue; }
      edit[rel(p)] = "allow";
    }
    for (const d of deniedWrites) edit[d] = "deny";
    permission["edit"] = edit;
  } else permission["edit"] = "deny";
  if (!has("shell")) permission["bash"] = "deny";
  if (!has("read")) permission["read"] = "deny";
  if (!has("search")) for (const t of ["grep", "glob", "list"]) permission[t] = "deny";
  permission["task"] = a.lead ? { "*": "deny", [`${AGENT_PREFIX}*`]: "allow" } : "deny";
  const stages = a.stages[0] === "*" ? "all stages (coordinates the team)" : `stages: ${a.stages.join(", ")}`;
  return {
    mode: a.lead ? "primary" : "subagent",
    description: `${a.name}, an SMSAI team agent (${stages}).`,
    prompt: `{file:./${PROMPTS_DIR}/${a.id}.md}`,
    ...(a.model ? { model: a.model } : {}),
    permission,
  };
}

/** The top-level `permission`: deny by default, then each tool's own rules. */
export function globalPermission(pp: PathPolicy): Record<string, unknown> {
  const read: Rules = { ...READ_RULES };
  for (const p of [...pp.forbidden, ...(pp.readDenied ?? [])].map(rel).filter(Boolean).flatMap(covering)) read[p] = "deny";
  const edit: Rules = { "*": "deny" };
  for (const d of protectedWrites(pp)) edit[d] = "deny";
  return {
    "*": "deny",
    read,
    grep: "allow", glob: "allow", list: "allow",
    edit,
    bash: bashRules(),
    skill: "allow",
    task: "deny",
    webfetch: "deny",
    external_directory: "deny",
  };
}
