// The Codex settings check (doctor, run start, report). `.codex/config.toml` is a machine file SMSAI writes whole, so the
// check compares it with what `sync` would write on this machine; any difference (a hand edit, a moved Node binary, a
// policy change not yet synced) stops. Codex applies a project config only when the user's own config marks the project
// trusted (H-26c), which setup never writes: an untrusted project is "not enforced".
// Level: "partly enforced" at best: Codex's sandbox holds the profile for every agent, but a role cannot narrow it
// (H-15 no), so per-agent write paths are checked by the runner at handoff and commit only.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import type { HostFinding, SettingsCheckResult } from "../claude-code/settings-check.ts";
import { pathPolicyOf } from "../claude-code/adapter.ts";
import { machineVars, renderMachine } from "../../setup/machine.ts";
import { CODEX_CONFIG, codexConfigToml, existsOn } from "./config.ts";
import { defaultCodexHome } from "./usage.ts";

/** Whether the user's Codex config has `[projects."<dir>"]` with `trust_level = "trusted"` (a plain-text read, no TOML parser). */
export function projectTrusted(userConfig: string, dir: string): boolean {
  const lines = userConfig.split(/\r?\n/);
  const header = (l: string): string | null => {
    const m = /^\s*\[\s*projects\s*\.\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*\]\s*(#.*)?$/.exec(l);
    if (!m) return null;
    const k = m[1]!;
    try {
      return k.startsWith('"') ? (JSON.parse(k) as string) : k.slice(1, -1);
    } catch {
      return null;
    }
  };
  for (let i = 0; i < lines.length; i++) {
    if (header(lines[i]!) !== dir) continue;
    for (let j = i + 1; j < lines.length && !/^\s*\[/.test(lines[j]!); j++) {
      if (/^\s*trust_level\s*=\s*["']trusted["']\s*(#.*)?$/.test(lines[j]!)) return true;
    }
  }
  // The inline form: [projects] then "<dir>" = { trust_level = "trusted" }
  const esc = dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^\\s*["']${esc}["']\\s*=\\s*\\{[^}]*trust_level\\s*=\\s*["']trusted["']`, "m").test(userConfig);
}

export function checkCodexSettings(projectDir: string, o: { codexHome?: string } = {}): SettingsCheckResult {
  const findings: HostFinding[] = [];
  const filesRead: string[] = [];
  const file = join(projectDir, CODEX_CONFIG);
  if (!existsSync(file)) {
    findings.push({ severity: "stop", rule: "settings-missing", file: CODEX_CONFIG, message: `${CODEX_CONFIG} is missing: run \`smsai sync\` on this machine (it is never committed)` });
    return { ok: false, level: "not enforced", findings, filesRead };
  }
  filesRead.push(CODEX_CONFIG);
  const read = (rel: string): string | null => (existsSync(join(projectDir, rel)) ? readFileSync(join(projectDir, rel), "utf8") : null);
  let want: string | null = null;
  try {
    want = renderMachine(codexConfigToml({ pathPolicy: pathPolicyOf({ read }), exists: existsOn(projectDir) }), machineVars(projectDir));
  } catch (e) {
    findings.push({ severity: "stop", rule: "policy-unreadable", message: `the policy could not be read, so ${CODEX_CONFIG} cannot be checked: ${(e as Error).message}` });
  }
  if (want !== null && readFileSync(file, "utf8") !== want) {
    findings.push({ severity: "stop", rule: "config-changed", file: CODEX_CONFIG, message: `${CODEX_CONFIG} differs from what SMSAI writes on this machine (a hand edit, a moved Node or SMSAI, or a policy change): run \`smsai sync\`` });
  }
  const userFile = join(o.codexHome ?? defaultCodexHome(), "config.toml");
  let dir = projectDir;
  try { dir = realpathSync(projectDir); } catch { /* as given */ }
  const user = existsSync(userFile) ? readFileSync(userFile, "utf8") : "";
  if (user) filesRead.push(userFile);
  const trusted = projectTrusted(user, dir);
  if (!trusted) {
    findings.push({ severity: "stop", rule: "project-not-trusted", file: userFile, message: `Codex ignores ${CODEX_CONFIG} until you trust this project: add [projects.${JSON.stringify(dir)}] with trust_level = "trusted" to ${userFile} (or accept Codex's trust prompt). SMSAI never writes your Codex config.` });
  }
  const stops = findings.some((f) => f.severity === "stop");
  return { ok: !stops, level: !trusted || stops ? "not enforced" : "partly enforced", findings, filesRead };
}
