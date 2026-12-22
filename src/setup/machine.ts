// Machine files (m4/PLAN.md C1): a generated file whose content holds this machine's absolute paths, such as Codex's
// `.codex/config.toml` (its permission profile accepts absolute paths only). The adapter writes tokens; setup and sync
// put this machine's values in on write and take them out again on read, so the lock (committed with `.smsai/`) records
// one machine-neutral hash for every teammate. A machine file is never committed: setup lists it in `.git/info/exclude`
// in both modes, and each teammate's `smsai sync` writes their own.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";

export const MACHINE_TOKENS = {
  project: "{{SMSAI_PROJECT}}",
  home: "{{SMSAI_HOME}}",
  node: "{{SMSAI_NODE}}",
  cli: "{{SMSAI_CLI}}",
} as const;

export type MachineVars = Record<string, string>;

/** This machine's values: the project folder, the user's home, the Node binary and SMSAI's own entry script. */
export function machineVars(root: string): MachineVars {
  const cli = fileURLToPath(new URL(`../cli${extname(fileURLToPath(import.meta.url))}`, import.meta.url));
  return { [MACHINE_TOKENS.project]: realpathSync(root), [MACHINE_TOKENS.home]: homedir(), [MACHINE_TOKENS.node]: process.execPath, [MACHINE_TOKENS.cli]: cli };
}

export function renderMachine(template: string, vars: MachineVars): string {
  let out = template;
  for (const [t, v] of Object.entries(vars)) out = out.split(t).join(v);
  return out;
}

/** The template form of a file on disk: the longest values first, so a home folder inside the project path cannot split it. */
export function unrenderMachine(text: string, vars: MachineVars): string {
  let out = text;
  for (const [t, v] of Object.entries(vars).filter(([, v]) => v.length > 1).sort((a, b) => b[1].length - a[1].length)) out = out.split(v).join(t);
  return out;
}
