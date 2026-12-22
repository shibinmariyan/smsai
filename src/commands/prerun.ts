// Checks at run start that read the user's side of the setup (plan section 8 items 17 and 18): the host must ask before the user's
// decision commands (R24, R9) and no policy layer may lower a core protection (R17). Every runner call after the start is watched by
// the integrity check (R44); this is the "refuse to start" half.
import { projectHosts } from "../hosts/registry.ts";
import { checkPolicy } from "../policy/check.ts";
import { hostNotEnforced, orgPolicyLowers, productionEnv, templateSecret } from "../run/start-checks.ts";
import type { Refusal } from "../run/types.ts";
import { productionEnvNames } from "../gates/env-check.ts";
import { isTemplatePath, scanFiles } from "../gates/secret-scan.ts";
import { falsePositiveViews } from "../gates/secret-rules.ts";
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { loadOrgPolicy, secretSupport, type Io } from "./common.ts";

// Claude Code's decision rules, and OpenCode's stops that would let an agent do what the user decides or reach the controls
// (src/hosts/opencode/settings-check.ts). Codex: an untrusted project or a changed config means Codex applies no SMSAI
// profile. Copilot: without the user settings, the trusted folder or `smsai` on the PATH, neither the sandbox policy, the
// hook nor the runner's MCP server is in place.
const DECISION_RULES = new Set([
  "decision-not-asked", "decision-allowed", "bypass-permissions", "settings-missing", "default-allow", "protected-writable", "task-unlimited",
  "project-not-trusted", "config-changed", "policy-unreadable",
  "user-settings", "user-settings-unreadable", "folder-not-trusted", "runner-not-on-path",
]);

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
  // P1: production credentials in the environment the agents run with (names only).
  const prodNames = productionEnvNames(io.env);
  if (prodNames.length > 0) return productionEnv(prodNames.map((n) => ({ code: "production-env", message: n })));
  // P1: an environment template with a real-looking value would reach the model provider. Shown with the line that marks
  // a false positive (and recorded as shown, which `approve secret` requires).
  const templates = templateFiles(projectDir);
  if (templates.length > 0) {
    const sec = secretSupport(io, projectDir);
    const loaded = sec.load();
    const userRules = loaded.problems.length === 0 ? loaded.rules : [];
    const marks = sec.marks(scanFiles(projectDir, templates, { userRules }).findings);
    const open = scanFiles(projectDir, templates, { userRules, falsePositives: marks }).findings.filter((f) => f.inTemplate);
    const views = falsePositiveViews(open);
    if (views.length > 0) {
      sec.shown(views);
      return templateSecret(views.map((v) => ({ code: "template-secret", message: v.line })));
    }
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

const SKIP = new Set(["node_modules", ".git", ".smsai", ".venv", "venv", "__pycache__", "dist", "build", "target", ".next"]);

/** Environment templates in the project (project-relative), bounded walk. */
function templateFiles(root: string, limit = 20_000): string[] {
  const out: string[] = [];
  let seen = 0;
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (++seen > limit) return;
      const abs = join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(abs); continue; }
      const rel = relative(root, abs).split(sep).join("/");
      if (e.isFile() && isTemplatePath(rel)) out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}
