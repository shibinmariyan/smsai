// Checks at run start that read the user's side of the setup (plan section 8 items 17 and 18): the host must ask before the user's
// decision commands (R24, R9) and no policy layer may lower a core protection (R17). Every runner call after the start is watched by
// the integrity check (R44); this is the "refuse to start" half.
import { checkClaudeCodeSettings } from "../hosts/claude-code/settings-check.ts";
import { checkPolicy } from "../policy/check.ts";
import { hostNotEnforced, orgPolicyLowers } from "../run/start-checks.ts";
import type { Refusal } from "../run/types.ts";
import { loadOrgPolicy, type Io } from "./common.ts";

const DECISION_RULES = new Set(["decision-not-asked", "decision-allowed", "bypass-permissions", "settings-missing"]);

/** A refusal when the run must not start, else null. Reads only. */
export function runStartRefusal(io: Io, projectDir: string): Refusal | null {
  const host = checkClaudeCodeSettings({ projectDir }).findings.filter((f) => f.severity === "stop" && DECISION_RULES.has(f.rule));
  if (host.length > 0) {
    return hostNotEnforced(host.map((f) => ({ code: f.rule, ...(f.file ? { at: f.file } : {}), message: f.message })));
  }
  const org = loadOrgPolicy(io);
  if (org) {
    const findings = checkPolicy(org);
    if (findings.length > 0) {
      return orgPolicyLowers("organisation", findings.map((f) => ({ code: f.rule, at: f.at, message: `${f.rule}: ${f.message}` })));
    }
  }
  return null;
}
