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
  level: "enforced" | "not enforced";
  findings: HostFinding[];
  filesRead: string[];
}

export interface SettingsCheckOptions {
  projectDir: string;
  homeDir?: string;
  managedPath?: string;
  /** Allow rules SMSAI generated (from generated.lock). Any other allow rule stops the run. */
  generatedAllow?: readonly string[];
}

interface RawSettings {
  permissions?: { allow?: unknown; deny?: unknown; ask?: unknown; defaultMode?: unknown };
  sandbox?: { enabled?: unknown };
}

export const DECISION_COMMANDS = PROTECTED_COMMANDS.filter((c) => c.protection === "P6").map((c) => c.sample);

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
  const allow: Array<{ rule: string; file: string }> = [];
  const ask: string[] = [];
  let defaultMode: { value: unknown; file: string } | null = null;
  let sandbox: { value: unknown; file: string } | null = null;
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
    for (const rule of strings(s.permissions?.allow)) allow.push({ rule, file: f.path });
    ask.push(...strings(s.permissions?.ask));
    // Highest precedence wins for single values: the first file that sets it.
    if (defaultMode === null && s.permissions?.defaultMode !== undefined) defaultMode = { value: s.permissions.defaultMode, file: f.path };
    if (sandbox === null && s.sandbox?.enabled !== undefined) sandbox = { value: s.sandbox.enabled, file: f.path };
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

  if (opts.generatedAllow) {
    const generated = new Set(opts.generatedAllow.map((r) => r.trim()));
    for (const a of allow) {
      if (!generated.has(a.rule.trim())) {
        findings.push({ severity: "stop", rule: "allow-added", file: a.file,
          message: `allow rule "${a.rule}" was not generated by SMSAI (an "always allow" or a hand edit); remove it, or add it as a request with \`smsai allow\` (R44)` });
      }
    }
  }

  const stop = findings.some((f) => f.severity === "stop");
  return { ok: !stop, level: stop ? "not enforced" : "enforced", findings, filesRead };
}
