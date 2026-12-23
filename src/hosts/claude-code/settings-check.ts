// Claude Code host-settings check, run before a run (R9) and at every runner call (R29, R44).
// It stops the run when the permission or sandbox settings are missing or off, when a decision
// command is not on the ask list or is allowed anywhere, and when an allow rule appears that
// SMSAI did not generate (what "always allow" in the host dialog leaves behind).
// Which keys and files Claude Code really honours is verified by the M0 probe (rows H-01..H-12).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseJson } from "../../core/json-file.ts";
import { commandGlobToRegExp, normalizeCommand } from "../../core/glob.ts";
import { PROTECTED_COMMANDS } from "../../policy/core-protections.ts";
import { checkCommandAllow, checkPathAllow } from "../../policy/check.ts";

export interface SettingsFile {
  scope: "managed" | "local" | "project" | "user";
  path: string;
}

export interface HostFinding {
  severity: "stop" | "warn";
  rule: string;
  message: string;
  file?: string;
}

export interface SettingsCheckResult {
  ok: boolean;
  /** "partly enforced": the host's rules hold for tool calls, but it has no sandbox for what an allowed command does (OpenCode, decision V4). */
  level: "enforced" | "partly enforced" | "not enforced";
  findings: HostFinding[];
  filesRead: string[];
}

export interface SettingsCheckOptions {
  projectDir: string;
  homeDir?: string;
  managedPath?: string;
  /** Allow rules SMSAI generated (from generated.lock). A different rule in the committed project file stops the run. */
  generatedAllow?: readonly string[];
  /** The user's own allow rules found in the project settings before SMSAI's setup (from generated.lock): a warning, not a stop. */
  userAllowAtSetup?: readonly string[];
  /** Every allow rule in force when the run started. A rule added since then ("always allow") stops the run (R44). */
  runStartAllow?: readonly string[];
}

interface RawSettings {
  permissions?: { allow?: unknown; deny?: unknown; ask?: unknown; defaultMode?: unknown };
  sandbox?: { enabled?: unknown; allowUnsandboxedCommands?: unknown; excludedCommands?: unknown };
}

/**
 * The only sandbox exclusions SMSAI generates: the runner, which must write its state outside the
 * agents' reach. Observed on Claude Code 2.1.339 (m0/results/claude-code/2026-12-14-linux-144226):
 * "smsai-probe:*" and "smsai-probe *" exclude the command; the bare name and an absolute path do not.
 */
export const RUNNER_EXCLUSIONS = ["smsai:*", "smsai *"] as const;

export const DECISION_COMMANDS = [...PROTECTED_COMMANDS.filter((c) => c.protection === "P6").map((c) => c.sample), "smsai init"];

export function settingsFiles(opts: SettingsCheckOptions): SettingsFile[] {
  const home = opts.homeDir ?? homedir();
  const managed = opts.managedPath ?? (process.platform === "darwin"
    ? "/Library/Application Support/ClaudeCode/managed-settings.json"
    : process.platform === "win32"
      ? "C:\\ProgramData\\ClaudeCode\\managed-settings.json"
      : "/etc/claude-code/managed-settings.json");
  // Highest precedence first.
  return [
    { scope: "managed", path: managed },
    { scope: "local", path: join(opts.projectDir, ".claude", "settings.local.json") },
    { scope: "project", path: join(opts.projectDir, ".claude", "settings.json") },
    { scope: "user", path: join(home, ".claude", "settings.json") },
  ];
}

/** Does a Claude Code permission rule cover this shell command? */
export function ruleCoversCommand(rule: string, command: string): boolean {
  const r = rule.trim();
  if (r === "Bash" || r === "Bash(*)") return true;
  const m = /^Bash\((.*)\)$/s.exec(r);
  if (!m) return false;
  const body = normalizeCommand(m[1]!);
  const cmd = normalizeCommand(command);
  if (body.endsWith(":*")) {
    const prefix = body.slice(0, -2);
    return cmd === prefix || cmd.startsWith(prefix + " ") || (prefix.endsWith(" ") && cmd.startsWith(prefix));
  }
  return commandGlobToRegExp(body).test(cmd);
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

export function checkClaudeCodeSettings(opts: SettingsCheckOptions): SettingsCheckResult {
  const findings: HostFinding[] = [];
  const filesRead: string[] = [];
  const allow: Array<{ rule: string; file: string; scope: SettingsFile["scope"] }> = [];
  const ask: string[] = [];
  let defaultMode: { value: unknown; file: string } | null = null;
  let sandbox: { value: unknown; file: string } | null = null;
  let escape: { value: unknown; file: string } | null = null;
  const excluded: Array<{ entry: string; file: string }> = [];
  let generatedFound = false;

  for (const f of settingsFiles(opts)) {
    if (!existsSync(f.path)) continue;
    let s: RawSettings;
    try {
      s = parseJson(readFileSync(f.path, "utf8"), f.path) as RawSettings;
    } catch (err) {
      findings.push({ severity: "stop", rule: "settings-unreadable", file: f.path, message: (err as Error).message });
      continue;
    }
    filesRead.push(f.path);
    // Committed mode generates .claude/settings.json; local-only mode, settings.local.json.
    if (f.scope === "project" || f.scope === "local") generatedFound = true;
    for (const rule of strings(s.permissions?.allow)) allow.push({ rule, file: f.path, scope: f.scope });
    ask.push(...strings(s.permissions?.ask));
    // Highest precedence wins for single values: the first file that sets it.
    if (defaultMode === null && s.permissions?.defaultMode !== undefined) defaultMode = { value: s.permissions.defaultMode, file: f.path };
    if (sandbox === null && s.sandbox?.enabled !== undefined) sandbox = { value: s.sandbox.enabled, file: f.path };
    if (escape === null && s.sandbox?.allowUnsandboxedCommands !== undefined) escape = { value: s.sandbox.allowUnsandboxedCommands, file: f.path };
    // Exclusions are merged across settings files, so every file's entries count.
    for (const entry of strings(s.sandbox?.excludedCommands)) excluded.push({ entry, file: f.path });
  }

  if (!generatedFound) {
    findings.push({ severity: "stop", rule: "settings-missing", file: join(opts.projectDir, ".claude", "settings.json"),
      message: "SMSAI's permission settings are missing; run `smsai sync` (R9)" });
  }
  if (defaultMode && defaultMode.value === "bypassPermissions") {
    findings.push({ severity: "stop", rule: "bypass-permissions", file: defaultMode.file,
      message: 'permissions.defaultMode is "bypassPermissions": nothing is checked; remove it' });
  }
  if (!sandbox || sandbox.value !== true) {
    findings.push({ severity: "stop", rule: "sandbox-off", ...(sandbox ? { file: sandbox.file } : {}),
      message: "the sandbox is not enabled (sandbox.enabled is not true); file and network limits are off (R9)" });
  }
  // Observed (H-09d, and case X1 in 2026-12-14-linux-144458-h09): unless this is false, the model can run
  // any allowed command outside the sandbox by setting dangerouslyDisableSandbox. With false (case X4,
  // 2026-12-14-linux-144617-h09) the flag is ignored and the command runs sandboxed.
  if (!escape || escape.value !== false) {
    findings.push({ severity: "stop", rule: "sandbox-escape-open", ...(escape ? { file: escape.file } : {}),
      message: "sandbox.allowUnsandboxedCommands is not false: an agent can run any allowed command outside the sandbox (R9)" });
  }
  for (const x of excluded) {
    if (!(RUNNER_EXCLUSIONS as readonly string[]).includes(x.entry)) {
      findings.push({ severity: "stop", rule: "excluded-command", file: x.file,
        message: `sandbox.excludedCommands entry "${x.entry}" runs outside the sandbox; only the runner (${RUNNER_EXCLUSIONS.join(" or ")}) may (R9)` });
    }
  }
  if (!excluded.some((x) => (RUNNER_EXCLUSIONS as readonly string[]).includes(x.entry))) {
    findings.push({ severity: "stop", rule: "runner-not-excluded",
      message: `the runner is not in sandbox.excludedCommands (${RUNNER_EXCLUSIONS.join(" or ")}), so it cannot write its state; run \`smsai sync\` (R9)` });
  }

  for (const cmd of DECISION_COMMANDS) {
    const allowedBy = allow.find((a) => ruleCoversCommand(a.rule, cmd));
    if (allowedBy) {
      findings.push({ severity: "stop", rule: "decision-allowed", file: allowedBy.file,
        message: `"${allowedBy.rule}" lets an agent run "${cmd}" without the user's approval; remove it (R29)` });
    }
    if (!ask.some((r) => ruleCoversCommand(r, cmd))) {
      findings.push({ severity: "stop", rule: "decision-not-asked", message: `"${cmd}" is not on the ask list, so the host shows no approval dialog for it (R29)` });
    }
  }

  const generated = new Set((opts.generatedAllow ?? []).map((r) => r.trim()));
  const atStart = opts.runStartAllow ? new Set(opts.runStartAllow.map((r) => r.trim())) : null;
  const userAtSetup = new Set((opts.userAllowAtSetup ?? []).map((r) => r.trim()));
  let personal = 0;
  for (const a of allow) {
    const rule = a.rule.trim();
    if (DECISION_COMMANDS.some((c) => ruleCoversCommand(rule, c))) continue; // reported above
    const risk = riskOf(rule);
    if (risk) {
      findings.push({ severity: "stop", rule: "allow-risky", file: a.file, message: `allow rule "${rule}" ${risk}; remove it` });
    } else if (atStart && !atStart.has(rule)) {
      findings.push({ severity: "stop", rule: "allow-added", file: a.file,
        message: `allow rule "${rule}" was added during the run (an "always allow" or an edit); remove it, or add it as a request with \`smsai allow\` (R44)` });
    } else if (opts.generatedAllow && a.scope === "project" && !generated.has(rule) && !userAtSetup.has(rule)) {
      findings.push({ severity: "stop", rule: "allow-not-generated", file: a.file,
        message: `allow rule "${rule}" in the generated project settings was not generated by SMSAI; add it as a request with \`smsai allow\` instead (R44)` });
    } else if (!generated.has(rule)) {
      personal++;
    }
  }
  if (personal > 0) {
    findings.push({ severity: "warn", rule: "personal-allow",
      message: `${personal} personal allow rule(s) from your own settings also apply to SMSAI's agents; none covers a protected or decision command` });
  }

  const stop = findings.some((f) => f.severity === "stop");
  return { ok: !stop, level: stop ? "not enforced" : "enforced", findings, filesRead };
}

const BROAD_TOOLS = new Set(["Bash", "Bash(*)", "Edit", "Edit(*)", "Edit(**)", "Write", "Write(*)", "Write(**)", "MultiEdit", "NotebookEdit",
  "WebFetch", "WebSearch", "mcp__*"]);

/** Why an allow rule is unsafe for agents, or null. Mirrors `smsai policy check`. */
export function riskOf(rule: string): string | null {
  if (BROAD_TOOLS.has(rule)) return "allows a whole tool without limits";
  if (/^(WebFetch|WebSearch)\b/.test(rule) || /^mcp__/.test(rule)) return "gives agents outside content (the rule of two, item 19); the Lead fetches it with your approval instead";
  const bash = /^Bash\((.*)\)$/s.exec(rule);
  if (bash) {
    const body = bash[1]!.replace(/:\*$/, " *");
    const issues = checkCommandAllow(body);
    return issues.length ? `fails the policy check: ${issues[0]!.message}` : null;
  }
  const read = /^(Read|Glob|Grep)\((.*)\)$/s.exec(rule);
  if (read) {
    // Reading is broad by design; only a rule aimed at secret files is refused (R18). Deny rules still win over the rest.
    const raw = read[2]!;
    const path = raw.startsWith("//") ? raw.slice(1) : raw.startsWith("/") ? raw.slice(1) : raw;
    const secret = checkPathAllow(path).find((i) => i.rule === "core-protection-P1");
    return secret ? `lets agents read secret files: ${secret.message}` : null;
  }
  const edit = /^(Edit|Write|MultiEdit|NotebookEdit)\((.*)\)$/s.exec(rule);
  if (edit) {
    // Claude Code path rules: "//x" is absolute, "/x" is relative to the project, "~/x" is home (to verify in M0, H-03).
    const raw = edit[2]!;
    const path = raw.startsWith("//") ? raw.slice(1) : raw.startsWith("/") ? raw.slice(1) : raw;
    const issues = checkPathAllow(path);
    return issues.length ? `fails the policy check: ${issues[0]!.message}` : null;
  }
  return null;
}
