// The OpenCode settings check (doctor, run start, report). It reads the config OpenCode RESOLVES (`opencode debug config`:
// the project file merged with the user's global config), because OpenCode drops unknown keys without an error (M0) and
// a global agent or rule can change what applies. Without the binary it falls back to the project file and says so.
// Rule semantics as observed (M0 H-04, H-15): within a tool the later matching rule wins; an agent's rules come after the
// global ones. Level: "partly enforced" at best, because OpenCode has no sandbox (H-07 to H-09 no; decision V4).
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DECISION_COMMANDS, type HostFinding, type SettingsCheckResult } from "../claude-code/settings-check.ts";
import { AGENT_PREFIX } from "./config.ts";
import { CONFIG_FILE, LEAD_AGENT } from "./adapter.ts";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** OpenCode's wildcard: `*` any run of characters, `?` one, the rest literal, whole string. */
export function wildcard(pattern: string, value: string): boolean {
  const re = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${re}$`, "s").test(value);
}

/**
 * The action for `value` under one tool's rules, layered (global, then agent): the last matching rule wins. `opencode
 * debug config` masks the value of a key that looks like a credential (`"*credentials*.json": "***"`, seen 2026-12-22);
 * a masked action is returned as "***", which no check treats as allow.
 */
export function evaluate(layers: readonly unknown[], value: string): string | null {
  let out: string | null = null;
  for (const l of layers) {
    if (typeof l === "string") out = l;
    else if (isObj(l)) for (const [p, a] of Object.entries(l)) if (typeof a === "string" && wildcard(p, value)) out = a;
  }
  return out;
}

/** A tool's layers for one agent: the global `*`, the global tool entry, the agent's `*`, the agent's tool entry. */
function layers(global: Json, agent: Json | null, tool: string): unknown[] {
  const ap = agent && isObj(agent["permission"]) ? (agent["permission"] as Json) : {};
  return [global["*"], global[tool], ap["*"], ap[tool]].filter((x) => x !== undefined);
}

export interface Resolved { config: Json | null; source: "resolved" | "file" | "none"; note?: string }

/** `opencode debug config` in the project (binary from $SMSAI_OPENCODE_BIN, default `opencode`), else the project file. */
export function resolveOpenCodeConfig(projectDir: string, env: NodeJS.ProcessEnv = process.env): Resolved {
  const bin = env["SMSAI_OPENCODE_BIN"] ?? "opencode";
  // stdout goes to a file: through a pipe OpenCode 1.18.34 exits before the output is flushed (seen cut at 145,906
  // characters, 2026-12-22), and the resolved config, with every agent's prompt expanded, is often longer.
  const tmp = mkdtempSync(join(tmpdir(), "smsai-opencode-config-"));
  const outFile = join(tmp, "config.json");
  let stdout = "";
  const fd = openSync(outFile, "w");
  let r: ReturnType<typeof spawnSync>;
  try {
    r = spawnSync(bin, ["debug", "config"], { cwd: projectDir, stdio: ["ignore", fd, "pipe"], timeout: 30_000, env });
  } finally {
    closeSync(fd);
  }
  try { stdout = readFileSync(outFile, "utf8"); } finally { rmSync(tmp, { recursive: true, force: true }); }
  let why = r.error ? (r.error as NodeJS.ErrnoException).code ?? r.error.message : `exit ${r.status}`;
  if (!r.error && r.status === 0) {
    const text = stdout.slice(stdout.indexOf("{"));
    try {
      const v = JSON.parse(text) as unknown;
      if (isObj(v)) return { config: v, source: "resolved" };
      why = "output is not a JSON object";
    } catch (e) {
      why = `output is not JSON (${(e as Error).message})`;
    }
  }
  const f = join(projectDir, CONFIG_FILE);
  if (!existsSync(f)) return { config: null, source: "none", note: `\`${bin} debug config\` did not run (${why}) and there is no ${CONFIG_FILE}` };
  try {
    const v = JSON.parse(readFileSync(f, "utf8")) as unknown;
    return isObj(v) ? { config: v, source: "file", note: `\`${bin} debug config\` did not run (${why}); checked ${CONFIG_FILE} only, without the user's global config` } : { config: null, source: "none", note: `${CONFIG_FILE} is not a JSON object` };
  } catch (e) {
    return { config: null, source: "none", note: `${CONFIG_FILE}: ${(e as Error).message}` };
  }
}

export function checkOpenCodeConfig(resolved: Resolved): SettingsCheckResult {
  const findings: HostFinding[] = [];
  const stop = (rule: string, message: string): void => { findings.push({ severity: "stop", rule, message, file: CONFIG_FILE }); };
  const warn = (rule: string, message: string): void => { findings.push({ severity: "warn", rule, message, file: CONFIG_FILE }); };
  const cfg = resolved.config;
  if (!cfg) {
    stop("settings-missing", `no OpenCode settings: ${resolved.note ?? "nothing to read"} (run smsai setup --add opencode)`);
    return { ok: false, level: "not enforced", findings, filesRead: [] };
  }
  if (resolved.source === "file") warn("config-not-resolved", resolved.note ?? "the resolved config was not checked");
  const global = isObj(cfg["permission"]) ? (cfg["permission"] as Json) : {};
  const agents = isObj(cfg["agent"]) ? (cfg["agent"] as Json) : {};
  const ours = Object.entries(agents).filter(([n]) => n.startsWith(AGENT_PREFIX)).map(([n, a]) => [n, isObj(a) ? a : {}] as const);
  if (global["*"] !== "deny") stop("default-allow", `permission "*" is ${JSON.stringify(global["*"] ?? null)}; SMSAI needs "deny" so a tool no rule allows is not offered`);
  if (!ours.some(([n]) => n === LEAD_AGENT)) stop("settings-missing", `agent ${LEAD_AGENT} is missing (run smsai setup --add opencode)`);

  // The user's decisions: never allowed, for the global rules and for every SMSAI agent.
  for (const [who, agent] of [["(global)", null] as const, ...ours]) {
    for (const c of DECISION_COMMANDS) {
      const a = evaluate(layers(global, agent, "bash"), c);
      if (a === "allow") stop("decision-allowed", `${who}: \`${c}\` is allowed; it is the user's decision and must ask`);
      else if (a !== "ask" && who === "(global)") warn("decision-not-asked", `\`${c}\` is ${a ?? "not listed"}, not ask: the user runs it in a terminal`);
    }
    // SMSAI's state: no agent's file tools write it (the shell cannot be held without a sandbox: partly enforced).
    if (agent) {
      for (const probe of [".smsai/state.json", "opencode.json", "AGENTS.md", ".git/config"]) {
        if (evaluate(layers(global, agent, "edit"), probe) === "allow") stop("protected-writable", `${who}: the edit tool may write ${probe}`);
      }
      const isLead = who === LEAD_AGENT;
      // H-20: a Lead that may start the built-in `general` agent hands work to an agent with no limits.
      if (evaluate(layers(global, agent, "task"), "general") === "allow") stop("task-unlimited", `${who}: may start the built-in \`general\` agent, which has none of SMSAI's limits`);
      if (!isLead && evaluate(layers(global, agent, "task"), `${AGENT_PREFIX}x`) === "allow") stop("task-unlimited", `${who}: may start other agents; only the Lead delegates`);
    }
  }
  if (global["external_directory"] !== "deny") warn("external-directory", `permission external_directory is ${JSON.stringify(global["external_directory"] ?? null)}; SMSAI generates "deny" (P1 reads outside the project)`);
  for (const n of Object.keys(agents).filter((x) => !x.startsWith(AGENT_PREFIX))) {
    const a = agents[n];
    if (isObj(a) && a["disable"] !== true && evaluate(layers(global, a, "bash"), "smsai approve R-1") === "allow") warn("other-agent", `agent ${n} (not SMSAI's) may run the user's decision commands; the Lead cannot start it, but a person who switches to it can`);
  }
  if (cfg["default_agent"] !== LEAD_AGENT) warn("lead-not-default", `default_agent is ${JSON.stringify(cfg["default_agent"] ?? null)}, not ${LEAD_AGENT}: start OpenCode with --agent ${LEAD_AGENT}, or rerun setup with --consent-instructions`);
  const ok = !findings.some((f) => f.severity === "stop");
  return { ok, level: ok ? "partly enforced" : "not enforced", findings, filesRead: resolved.source === "none" ? [] : [CONFIG_FILE] };
}

export function checkOpenCodeSettings(projectDir: string, env: NodeJS.ProcessEnv = process.env): SettingsCheckResult {
  return checkOpenCodeConfig(resolveOpenCodeConfig(projectDir, env));
}
