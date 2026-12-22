// Checks at run start that read the user's side of the setup (plan section 8 items 17 and 18): the host must ask before the user's
// decision commands (R24, R9) and no policy layer may lower a core protection (R17). Every runner call after the start is watched by
// the integrity check (R44); this is the "refuse to start" half.
import { projectHosts } from "../hosts/registry.ts";
import { checkPolicy } from "../policy/check.ts";
import { hostNotEnforced, orgPolicyLowers } from "../run/start-checks.ts";
import type { Refusal } from "../run/types.ts";
import { loadOrgPolicy, type Io } from "./common.ts";

// Claude Code's decision rules, and OpenCode's stops that would let an agent do what the user decides or reach the controls
// (src/hosts/opencode/settings-check.ts).
const DECISION_RULES = new Set(["decision-not-asked", "decision-allowed", "bypass-permissions", "settings-missing", "default-allow", "protected-writable", "task-unlimited"]);

/** A refusal when the run must not start, else null. Reads only. */
export function runStartRefusal(io: Io, projectDir: string): Refusal | null {
  // Every host the project is set up for: the user may open any of them, so each must ask before the decision commands.
  const { hosts, unknown } = projectHosts(projectDir);
  const problems = [
    ...unknown.map((id) => ({ code: "unknown-host", message: `the project is set up for host "${id}", which this SMSAI does not know` })),
    ...hosts.flatMap((h) => h.checkSettings(projectDir, null).findings.filter((f) => f.severity === "stop" && DECISION_RULES.has(f.rule))
      .map((f) => ({ code: f.rule, ...(f.file ? { at: f.file } : {}), message: hosts.length > 1 ? `${h.title}: ${f.message}` : f.message }))),
  ];
  if (problems.length > 0) return hostNotEnforced(problems);
  const org = loadOrgPolicy(io);
  if (org) {
    const findings = checkPolicy(org);
    if (findings.length > 0) {
      return orgPolicyLowers("organisation", findings.map((f) => ({ code: f.rule, at: f.at, message: `${f.rule}: ${f.message}` })));
    }
  }
  return null;
}
