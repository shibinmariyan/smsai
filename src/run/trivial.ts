// The trivial tier's clearance (plan section 3, "The trivial tier (decision K3)"; section 8 item 3): one developer
// stage, then the runner gates: secret scan, debug-code scan, lint, type check and the full suite. No review runs, so
// the record is a `runner-gates` clearance bound to the staged tree and is never reported as a QA clearance.
// The runner also refuses a change that touches what makes a task not small, or more files than the limit.
import { PROTECTED_AREAS } from "../policy/core-protections.ts";
import { verifyCheckEvidence } from "../gates/check.ts";
import { scanDebugCode } from "../gates/debug-scan.ts";
import { isSecretFilePath, scanAddedLines } from "../gates/secret-scan.ts";
import type { SecretSupport } from "./context.ts";
import { prepareSecretScan, showFindings } from "./secrets.ts";
import { stagedAddedLines, stagedFiles } from "../git/git.ts";
import { excluder } from "../gates/tree-hash.ts";
import type { Clearance } from "./attempts.ts";
import { clearanceExclusions, currentTree, projectLayout } from "./clearance.ts";
import { confirmedFacts } from "./branch.ts";

const MANIFEST = /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|pyproject\.toml|poetry\.lock|uv\.lock|Pipfile(\.lock)?|requirements[^/]*\.txt|setup\.(py|cfg)|go\.(mod|sum)|Cargo\.(toml|lock)|composer\.(json|lock)|Gemfile(\.lock)?|pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|[^/]+\.(csproj|fsproj|vbproj|sln)|packages\.lock\.json)$/i;
const ENV_OR_SETTINGS = /(^|\/)(\.env[^/]*|[^/]+\.env(\.[^/]+)?|appsettings[^/]*\.json|settings(\.[^/]+)?\.(py|json|ya?ml|toml)|smsai\.json|config\/(settings|secrets)[^/]*)$/i;
const INFRA = /(^|\/)(infra(structure)?|terraform|k8s|kubernetes|helm|ansible|pulumi|cdk|docker|deploy(ment)?s?)\/|(^|\/)(Dockerfile[^/]*|docker-compose[^/]*\.ya?ml|[^/]+\.tf|[^/]+\.tfvars|Chart\.ya?ml|serverless\.ya?ml)$/i;
const MIGRATION = /(^|\/)(migrations?|alembic|flyway|liquibase|db\/migrate|prisma\/migrations)\/|(^|\/)schema\.(sql|prisma)$/i;
/** Choice: by name, since the plan lists "authentication" by path but gives no list. A heuristic; a miss means a change that should be higher tier passes the gate. */
const AUTH = /(^|[/._-])(auth|authn|authz|authentication|authorization|login|logout|oauth|oidc|saml|sso|password|passwd|jwt|session|credential|permission|rbac)s?([/._-]|$)/i;

export type NotSmallKind = "protected area" | "authentication" | "migration" | "settings or environment template" | "infrastructure" | "dependency manifest";

/** Why a staged path makes the task not small, or null (plan section 3, "A task is not small", by path). */
export function notSmallReason(path: string, facts: { migrations: string[]; infrastructure: string[]; envTemplates: string[] }): NotSmallKind | null {
  for (const a of PROTECTED_AREAS) {
    if (a.dir ? path === a.path || path.startsWith(`${a.path}/`) : path === a.path) return "protected area";
  }
  if (isSecretFilePath(path)) return "settings or environment template";
  const under = (list: string[]): boolean => list.some((v) => path === v || path.startsWith(`${v.replace(/\/+$/, "")}/`));
  if (MIGRATION.test(path) || under(facts.migrations)) return "migration";
  if (INFRA.test(path) || under(facts.infrastructure)) return "infrastructure";
  if (ENV_OR_SETTINGS.test(path) || under(facts.envTemplates)) return "settings or environment template";
  if (MANIFEST.test(path)) return "dependency manifest";
  if (AUTH.test(path)) return "authentication";
  return null;
}

export interface SmallCheck {
  problems: string[];
  files: string[];
}

/** The staged change against the trivial tier's limits: path classes and the file count. */
export function checkSmall(projectDir: string, exclusions: readonly string[], maxFiles: number): SmallCheck {
  const skip = excluder(exclusions);
  const files = stagedFiles(projectDir).filter((p) => !skip(p));
  const facts = confirmedFacts(projectDir);
  const problems: string[] = [];
  if (files.length > maxFiles) problems.push(`${files.length} files are staged; the trivial tier allows ${maxFiles}`);
  const by = new Map<string, string[]>();
  for (const f of files) {
    const k = notSmallReason(f, facts);
    if (k) (by.get(k) ?? by.set(k, []).get(k)!).push(f);
  }
  for (const [k, list] of by) problems.push(`${k}: ${list.slice(0, 3).join(", ")}${list.length > 3 ? ` and ${list.length - 3} more` : ""}; a task that touches this is not small`);
  return { problems, files };
}

export type GateKind = "lint" | "typecheck" | "test";
const GATE_KINDS: readonly GateKind[] = ["lint", "typecheck", "test"];
const KIND_LABEL: Record<GateKind, string> = { lint: "lint", typecheck: "type check", test: "full suite" };

export type TrivialResult = { ok: true; clearance: Clearance } | { ok: false; reasons: string[] };

/**
 * Evaluate the trivial gates for the developer's handoff. `checkRuns` are the `smsai check` runs the handoff cites: for each
 * confirmed lint, type-check and test command one passing run of exactly that command must be cited, and it must have
 * run on this staged tree: the record's tree hash (R61; replaces the earlier file-time comparison) equals the tree hash now.
 */
export function evaluateTrivial(o: { projectDir: string; runDir: string; checkRuns: readonly string[]; attempt: string; at: Date; maxFiles: number; secrets?: SecretSupport }): TrivialResult {
  const exclusions = clearanceExclusions(projectLayout(o.projectDir).docs);
  const tree = currentTree(o.projectDir, exclusions);
  if (!tree.ok) return { ok: false, reasons: [tree.reason] };
  const reasons: string[] = [];

  const small = checkSmall(o.projectDir, exclusions, o.maxFiles);
  reasons.push(...small.problems);

  const added = stagedAddedLines(o.projectDir).filter((a) => !isSecretFilePath(a.file));
  const prep = prepareSecretScan(o.secrets, added);
  if (!prep.ok) reasons.push(`secret rules are not valid: ${prep.problems[0]!.at ?? ""}: ${prep.problems[0]!.message}`);
  const secrets = scanAddedLines(added, prep.ok ? { userRules: prep.userRules, falsePositives: prep.marks } : {});
  if (secrets.length > 0) {
    reasons.push(`secret scan: ${secrets.length} finding(s), first ${secrets[0]!.file}:${secrets[0]!.line} (${secrets[0]!.kind})`);
    reasons.push(...showFindings(o.secrets, secrets).map((v) => v.message));
  }
  const debug = scanDebugCode(added);
  if (debug.length > 0) reasons.push(`debug-code scan: ${debug.length} finding(s), first ${debug[0]!.file}:${debug[0]!.line}`);

  const facts = confirmedFacts(o.projectDir);
  const wanted = GATE_KINDS.flatMap((k) => facts.commands.filter((c) => c.kind === k).map((c) => ({ kind: k, command: c.command })));
  if (wanted.length === 0) reasons.push("no confirmed lint, type-check or test command, so the runner has no gate to run (confirm commands at init)");
  const passed: string[] = [];
  const used = new Set<string>();
  for (const w of wanted) {
    const hit = o.checkRuns.find((id) => {
      const v = verifyCheckEvidence(o.runDir, id);
      return v.ok && v.record!.argv.join(" ") === w.command;
    });
    if (!hit) {
      reasons.push(`${KIND_LABEL[w.kind]}: no passing smsai check run of \`${w.command}\` is cited`);
      continue;
    }
    const rec = verifyCheckEvidence(o.runDir, hit).record!;
    if (rec.treeHash !== tree.hash) {
      reasons.push(`${KIND_LABEL[w.kind]}: check run ${hit} did not run on the staged tree (${rec.treeHash ? "the tree changed after it" : "nothing was staged and clean when it ran"}); stage the change and run it again`);
      continue;
    }
    used.add(hit);
    passed.push(`${KIND_LABEL[w.kind]} (${hit})`);
  }
  const absent = GATE_KINDS.filter((k) => !facts.commands.some((c) => c.kind === k)).map((k) => KIND_LABEL[k]);

  if (reasons.length > 0) return { ok: false, reasons };
  return {
    ok: true,
    clearance: {
      tree_hash: tree.hash, exclusions, files: tree.files, attempt: o.attempt, at: o.at.toISOString(), kind: "runner-gates",
      gates: { passed: ["secret scan", "debug-code scan", ...passed], absent, check_runs: [...used] },
    },
  };
}
