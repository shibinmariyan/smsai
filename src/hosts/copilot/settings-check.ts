// Copilot's user-level settings (decision C2) and the Copilot settings check (doctor, run start, report).
// The sandbox policy only takes effect from the user's `$COPILOT_HOME/settings.json` (H-26r/ra no, H-26u yes), with paths
// relative to the session folder, so one policy fits every project. Setup writes it only with the user's consent
// (`setup --consent-user-settings`), adds to the user's lists without removing anything, and never touches other keys.
// Repository hooks run only in a folder the user trusted (`trustedFolders` in `$COPILOT_HOME/config.json`), which SMSAI
// never writes. The MCP server is started as `smsai` from the PATH.
import { existsSync, readFileSync, realpathSync, accessSync, constants } from "node:fs";
import { isAbsolute, join, sep } from "node:path";
import { writeFileAtomic } from "../../core/json-file.ts";
import type { HostFinding, SettingsCheckResult } from "../claude-code/settings-check.ts";
import { userSandboxSettings } from "./config.ts";
import { defaultCopilotHome } from "./usage.ts";

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

export function userSettingsFile(home = defaultCopilotHome()): string {
  return join(home, "settings.json");
}

function readObject(file: string): Json | null {
  if (!existsSync(file)) return {};
  try {
    const v = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return isObj(v) ? v : null;
  } catch {
    return null;
  }
}

/** What is missing from the user's settings for SMSAI's policy; empty when nothing is. */
export function missingUserSettings(settings: Json): string[] {
  const want = userSandboxSettings();
  const sb = isObj(settings["sandbox"]) ? settings["sandbox"] : {};
  const fs = isObj(sb["userPolicy"]) && isObj((sb["userPolicy"] as Json)["filesystem"]) ? ((sb["userPolicy"] as Json)["filesystem"] as Json) : {};
  const list = (k: string): string[] => (Array.isArray(fs[k]) ? (fs[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
  const out: string[] = [];
  if (sb["enabled"] !== true) out.push("sandbox.enabled is not true");
  if (sb["sandboxMcpServers"] !== false) out.push("sandbox.sandboxMcpServers is not false (the runner would run inside the sandbox and could not record anything)");
  if (sb["allowBypass"] !== false) out.push("sandbox.allowBypass is not false (the model could ask to run a command outside the sandbox)");
  const denied = new Set(list("deniedPaths"));
  const ro = new Set(list("readonlyPaths"));
  const md = want.userPolicy.filesystem.deniedPaths.filter((p) => !denied.has(p));
  const mr = want.userPolicy.filesystem.readonlyPaths.filter((p) => !ro.has(p));
  if (md.length) out.push(`sandbox.userPolicy.filesystem.deniedPaths lacks ${md.join(", ")}`);
  if (mr.length) out.push(`sandbox.userPolicy.filesystem.readonlyPaths lacks ${mr.join(", ")}`);
  return out;
}

/** Write SMSAI's policy into the user's settings (with consent): add to the lists, set the three switches, keep the rest. */
export function writeUserSettings(home = defaultCopilotHome()): { file: string; changed: string[] } {
  const file = userSettingsFile(home);
  const cur = readObject(file);
  if (cur === null) throw new Error(`${file} is not a JSON object; SMSAI does not change a file it cannot read`);
  const changed = missingUserSettings(cur);
  if (changed.length === 0) return { file, changed };
  const want = userSandboxSettings();
  const sb: Json = isObj(cur["sandbox"]) ? { ...cur["sandbox"] } : {};
  const up: Json = isObj(sb["userPolicy"]) ? { ...(sb["userPolicy"] as Json) } : {};
  const fs: Json = isObj(up["filesystem"]) ? { ...(up["filesystem"] as Json) } : {};
  const merge = (k: "deniedPaths" | "readonlyPaths"): string[] => [...new Set([...(Array.isArray(fs[k]) ? (fs[k] as string[]) : []), ...want.userPolicy.filesystem[k]])];
  fs["deniedPaths"] = merge("deniedPaths");
  fs["readonlyPaths"] = merge("readonlyPaths");
  up["filesystem"] = fs;
  Object.assign(sb, { enabled: true, sandboxMcpServers: false, allowBypass: false, userPolicy: up });
  writeFileAtomic(file, JSON.stringify({ ...cur, sandbox: sb }, null, 2) + "\n");
  return { file, changed };
}

/** Whether `dir` is in Copilot's trusted folders (the folder or one above it). */
export function folderTrusted(home: string, dir: string): boolean {
  const cfg = readObject(join(home, "config.json"));
  const list = cfg && Array.isArray(cfg["trustedFolders"]) ? (cfg["trustedFolders"] as unknown[]).filter((x): x is string => typeof x === "string") : [];
  return list.some((t) => dir === t || dir.startsWith(t.endsWith(sep) ? t : t + sep));
}

function onPath(cmd: string, pathVar = process.env["PATH"] ?? ""): boolean {
  for (const d of pathVar.split(":")) {
    if (!d || !isAbsolute(d)) continue;
    try {
      accessSync(join(d, cmd), constants.X_OK);
      return true;
    } catch {
      /* not here */
    }
  }
  return false;
}

export function checkCopilotSettings(projectDir: string, o: { copilotHome?: string; pathVar?: string } = {}): SettingsCheckResult {
  const home = o.copilotHome ?? defaultCopilotHome();
  const findings: HostFinding[] = [];
  const file = userSettingsFile(home);
  const filesRead = existsSync(file) ? [file] : [];
  const cur = readObject(file);
  if (cur === null) findings.push({ severity: "stop", rule: "user-settings-unreadable", file, message: `${file} is not a JSON object, so the sandbox policy cannot be checked` });
  else for (const m of missingUserSettings(cur)) findings.push({ severity: "stop", rule: "user-settings", file, message: `${m}; run \`smsai setup --consent-user-settings\` to add SMSAI's policy to your Copilot settings (every MCP server you have then runs outside the sandbox)` });
  let dir = projectDir;
  try { dir = realpathSync(projectDir); } catch { /* as given */ }
  if (!folderTrusted(home, dir)) findings.push({ severity: "stop", rule: "folder-not-trusted", file: join(home, "config.json"), message: `Copilot runs the repository hook only in a folder you trust: start \`copilot\` in ${dir} and choose to remember the folder. SMSAI never writes your Copilot config.` });
  if (!onPath("smsai", o.pathVar)) findings.push({ severity: "stop", rule: "runner-not-on-path", message: "`smsai` is not on your PATH, so Copilot cannot start the runner's MCP server (.github/mcp.json runs `smsai mcp`); install SMSAI globally" });
  const stops = findings.some((f) => f.severity === "stop");
  return { ok: !stops, level: stops ? "not enforced" : "enforced", findings, filesRead };
}
